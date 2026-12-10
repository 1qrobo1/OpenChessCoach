# UX audit — board, puzzles, import, and the felt experience

**Date:** 2026-11-16  
**Scope:** current working tree on `lane/web-state`, installed `cm-chessboard@8.15.4`, and the two running app origins (`http://127.0.0.1:5199` Vite, `http://127.0.0.1:5000` built/LAN-style server).  
**Constraint:** no application code was changed and nothing was committed. This report is the only deliverable.

---

## 0. Verdict

The migration is not a failed rewrite. The new board is a real cm-chessboard integration, with legal-move dots, last-move/check markers, promotion, right-click annotation, keyboard square activation, and accessibility output. Most of what looks "broken" is one of four things:

1. **A runtime failure upstream of the board**: Stockfish/analysis is currently failing in both running origins, so the "Engine check" and review screens end in an error after a long wait.
2. **A data-model failure in puzzles**: Lichess sends a full solution line, but the app keeps only the first move. Puzzles are one-move exercises by construction.
3. **A split import architecture**: connecting an account syncs ratings only; importing games is a separate manual fetch/review flow.
4. **A handful of integration/layout gaps**: live resize locks the board at its loaded width, the puzzle board/feedback sit below the fold, and accessibility exposes 64 tab stops plus duplicate hidden board representations.

The single largest source of "jank" is not animation polish. It is that the user reaches the payoff — analysis, a hint, a full tactical line — and the app either cannot deliver it or makes them find another screen.

### Reported problems: verdict

| Report | Verdict |
| --- | --- |
| cm-chessboard migration incomplete / extensions not set up | **Partly confirmed.** Five extensions are registered and working, but configuration differs from the examples, several installed extensions are unused, annotations are not cleared on position change, and `legalTargets` is now a dead prop. |
| Puzzles have no hint button | **Confirmed in practice.** A local hint endpoint exists, but the UI only exposes it through "Set up OpenCoach"; the button never says "Hint" until optional AI setup is complete. |
| Finishing a puzzle does not lead into analysis | **Confirmed.** Completion updates training progress and starts an inline engine check; there is no saved review, no CTA to review/learning, and the inline check fails in the current runtime. |
| Puzzles longer than two moves are unsupported | **Confirmed.** The app accepts exactly one user move. The Lichess solution array is discarded after `solution[0]`; opponent replies are never played. |
| Adding an account does not auto-import | **Confirmed by design.** Account add starts a rating-history sync only. Games require Review → Import PGN → Connected accounts → Fetch games → select/review. |
| Subtle issues | See sections 1–5, especially live resize, below-the-fold board, duplicate accessibility output, annotation persistence, and the 90-second review dead end. |

### What I could verify directly

- Public puzzle load, click solve, touch solve, rating increment, theme/piece switching, resize, tab order, top-bar/search navigation.
- Lichess account add and rating sync with a public account (`thibault`), in an isolated browser profile.
- Connected-game fetch and the start of a review.
- PGN paste and the start of a review.

### What I could not verify directly

- **Promotion dialog interaction**: no easily reachable promotion position was present in the sampled public puzzles and the draft board starts from the initial position. The code path and CSS were reviewed, not exercised.
- **Review board orientation flip**: the flip control is wired in `ReviewWorkspace`, but a completed review could not be produced because the engine fails. The code path was reviewed, not exercised.
- **Drag on touch**: tap-to-move was exercised on a mobile-emulated context; drag was not separately re-tested in this audit.
- **Full review completion, saved-review learning flow**: blocked by the engine failure below.

### Critical runtime caveat

The running app cannot currently complete engine analysis:

- `GET http://127.0.0.1:5000/api/health` returns `engine.available: true` but `engine.workers: 0`.
- On `http://127.0.0.1:5000`, solving a puzzle returns HTTP 200 for `/api/analyze/stream`, then an SSE error event: `Engine exited`.
- A pasted PGN review made **two** `POST /api/review` attempts, both `503`, and failed after **~89.2 seconds** with `Engine exited`. The import modal stayed open.
- A connected Lichess game review failed quickly with `write EPIPE`.
- On `http://127.0.0.1:5199`, the same puzzle analysis and review requests are rejected with `403 {"error":"This origin is not allowed."}`. The UI renders `This origin is not allowed.` inside the Engine check panel. This is the **dev-origin allowlist mismatch**, not a chess/board bug (see §5).

This is an environment/runtime blocker, but it is also a product defect: the health check reports the engine as available because it checks that the binary file exists, not that a worker is initialized. The review button is enabled and the UI gives no warning until the request has already burned 90 seconds.

---

## 1. cm-chessboard

### 1.1 What the installed package provides

Installed package: `cm-chessboard@8.15.4` (`node_modules/cm-chessboard/package.json`). Its own README documents the core features and extensions:

- Core: no dependencies, ES-module, SVG-rendered, responsive, click/drag move input, multiple piece sets, chess960 castling input (`node_modules/cm-chessboard/README.md:10-18`).
- Defaults: `responsive: true`, `assetsUrl`, `assetsCache`, `cssClass`, `showCoordinates`, `borderType`, `pieces.file`, `animationDuration` (`README.md:121-141`).
- Move input: `enableMoveInput(eventHandler, color)`; events `moveInputStarted`, `validateMoveInput`, `moveInputCanceled`, `moveInputFinished`, `movingOverSquare`; `event.animate = false` opt-out for premove-style click moves (`README.md:189-227`).
- Orientation: `setOrientation(color, animated = false)` and `getOrientation()` (`README.md:179-187`).
- Cleanup: `destroy()` removes the board from the DOM (`README.md:293-297`).
- Extensions documented at `README.md:20-28` and `README.md:314-430`.

Extension sources present in the package:

| Extension | Source | What it does | Registered by this app? |
| --- | --- | --- | --- |
| Markers | `src/extensions/markers/Markers.js` | Square/circle/frame/dot/bevel markers; legal-move dots and bevels; auto-markers during input | **Yes** |
| Arrows | `src/extensions/arrows/Arrows.js` | Arrows with type/from/to filtering | **Yes** |
| RightClickAnnotator | `src/extensions/right-click-annotator/RightClickAnnotator.js` | Right-click drag arrows, right-click circles, modifier colors | **Yes** |
| PromotionDialog | `src/extensions/promotion-dialog/PromotionDialog.js` | Accessible promotion picker | **Yes** |
| Accessibility | `src/extensions/accessibility/Accessibility.js` | Braille alt, HTML table, pieces list, move-from/to form, optional keyboard input | **Yes** (with all extra outputs) |
| AutoBorderNone | `src/extensions/auto-border-none/AutoBorderNone.js` | Removes border below a width threshold | No (border is already `none`) |
| HtmlLayer | `src/extensions/html-layer/HtmlLayer.js` | Absolute-positioned HTML layers inside the board context | No (app uses its own overlay) |
| Persistence | `src/extensions/persistence/Persistence.js` | Saves/loads position in `localStorage`; explicitly says "work in progress, don't use it in production" | No (correctly) |
| PieceRotation | `src/extensions/piece-rotation/PieceRotation.js` | Rotates piece glyphs, e.g. 180° for a tablet between players | No |

The app's registration is in `apps/web/src/components/Board.jsx:134-172`; the extension array is `Board.jsx:151-157`. Marker types and sprites are defined at `Board.jsx:40-49`. Asset URLs are imported at `Board.jsx:9-19`.

### 1.2 Registration and configuration audit

| Feature | App configuration | Assessment |
| --- | --- | --- |
| Board instance | Created once in `useEffect(..., [])` at `Board.jsx:134-172`; prop changes synchronized in later effects | Correct lifecycle for a controlled board. `destroy()` is called at `Board.jsx:169`. |
| Position | `position: internalFenRef.current`; parent FEN sync at `Board.jsx:199-206` | Works. The board owns a local `internalFen` so local moves animate immediately; parent changes replace it. |
| Orientation | `orientation` prop; effect calls `setOrientation(orientation, false)` at `Board.jsx:189-193` | Wired, but only the review screen exposes a flip control (`review.jsx:607`). Puzzle/training never pass `orientation`, so a Black-to-move puzzle is shown White-at-bottom. |
| Responsive | `responsive: true` at `Board.jsx:140` | **Broken on live shrink.** See §1.3. Fresh narrow loads do work. |
| Assets | `assetsCache: false`, `assetsUrl: ''`, absolute sprite imports, CSS imports at `Board.jsx:9-12` | Appropriate for switching piece sets. All seven sprites contain 12 piece IDs. |
| Coordinates | `showCoordinates: true`, `borderType: BORDER_TYPE.none` (`Board.jsx:145-146`) | Verified 16 coordinate labels; legible at desktop/mobile. |
| Piece files | `style.pieces.file` selected from seven imported sprites (`Board.jsx:28-36`, `143-149`) | Verified cburnett → celtic switch at runtime; persisted to `openchesscoach.boardAppearance`; no 404s. |
| Animation | `animationDuration: 220` (`Board.jsx:149`) | cm-chessboard’s own completion animation; the old board’s custom slide animation is gone. |
| Move input | `enableMoveInput` without a color (`Board.jsx:176-187`), so both sides can move; callback validates turn and legality (`Board.jsx:309-343`) | Works for review exploration. It is not side-locked like the `validate-moves` example. |
| Legal moves | `Board.jsx:236-248`: removes dots, then `addLegalMovesMarkers` for the selected square | Works on click/drag start. Uses Markers’ dot/bevel types. |
| Last move | Custom `LAST_MOVE_MARKER` at `Board.jsx:40`; effect at `Board.jsx:262-267` | Works. Verified two yellow square markers after a move. |
| Check | `frameDanger` marker at `Board.jsx:269-274` | Works for the side to move’s king. Verified red frame after a checking move. |
| Review feedback | `REVIEW_MARKER_TYPES` and `reviewMarkerRef` at `Board.jsx:41-44`, `250-260`; badge overlay at `381-397` | Wires classification tint + badge. Not exercised because reviews fail upstream. |
| Best arrow | `BEST_ARROW_TYPE` at `Board.jsx:45`; effect at `276-282` | Works when `bestMove` is a UCI string; arrow uses cm Arrows. |
| Arrows / annotations | `Arrows` + `RightClickAnnotator` registered; sprite `/cm/arrows.svg` | Right-click drag worked on desktop. **Annotations persist across position changes** (see §1.6). No touch alternative. |
| Markers | `autoMarkers: MARKER_TYPE.framePrimary` (`Board.jsx:152`) | Differs from the markers example (`MARKER_TYPE.frame`) and validate-moves example (`MARKER_TYPE.square`). Functional, but the blue frame is only an input affordance; last-move highlighting relies on the custom marker. |
| Promotion | `PromotionDialog` registered (`Board.jsx:154`), CSS imported (`Board.jsx:12`), callback path at `Board.jsx:326-333` and `368-376` | Code path is plausible. Not exercised. `pendingPromotionRef` prevents the commit-on-finished path while the dialog is open. |
| Accessibility | `Accessibility` registered with `visuallyHidden: true, movePieceForm: true, boardAsTable: true, piecesAsList: true` (`Board.jsx:155`) | Generates the full hidden move form, HTML table, pieces list, plus braille alt. This duplicates the custom square buttons and creates a very long tab/AT experience. See §1.4. |
| Keyboard | Manual square decoration at `Board.jsx:103-121`, delegated `keydown` at `161-165`, handler at `345-379` | Enter/Space select and move squares. Works, but every square is a tab stop. `Accessibility`’s own `keyboardMoveInput` is left at its default `false`. |
| Cleanup | `observer.disconnect()`, remove listener, `board.destroy()` (`Board.jsx:166-171`) | Correct for the board. The surrounding puzzle analysis/hint requests are not aborted on unmount (see §1.6). |

### 1.3 The resize bug (confirmed in a real browser)

This is not a cosmetic complaint. It is reproducible:

1. Open `/puzzles` at 1440 × 900. The board is **642 × 642**, top at **502 px**, so its bottom is at **1144 px** — 244 px below a 900 px viewport.
2. Resize the window to 390 × 844. After 3 seconds the board is still **642 px** wide, starts at x=39 and ends at x=681. Document `scrollWidth` is **681 px** at a 390 px viewport, so the page scrolls horizontally by ~291 px.
3. Reload at 390 × 844. The board correctly becomes **312 px** wide and `scrollWidth` is **390 px**.

The failure is a CSS grid/intrinsic-width interaction, not cm’s `ResizeObserver` alone. At wide widths, `.puzzle-content` is a 3fr/2fr grid (`apps/web/src/styles.css:2013-2027`). `.training-board` is a grid item with `min-width: auto`; after cm sets its container’s inline pixel width, that width becomes the item’s min-content contribution. The grid track cannot shrink below it, so the board keeps its loaded desktop size. Fresh narrow loads never establish the large inline width, so they look correct. The mobile breakpoint at `styles.css:1939-1951` and `2251-2257` does not clear the intrinsic minimum.

The board itself is responding correctly to its context. The context has become 642 px because of the grid item. The root cause is therefore in the app’s layout rules, not in `cm-chessboard`’s resize implementation.

### 1.4 Accessibility: working, but overwhelming

Measured on a puzzle page:

- **64** `rect[data-square]` elements have `tabindex="0"` and `role="button"` (`Board.jsx:110-119`).
- Pressing Tab from `a1` goes `a1 → b1 → c1 … h1`, i.e. 64 stops before reaching the hint/next controls.
- The Accessibility extension also appends a visually-hidden `.cm-chessboard-accessibility` block containing a move-from/to form, a full 8×8 table, and a pieces list. The page’s visible text dump includes all of it.
- The SVG gets both a custom `aria-label` (`Board.jsx:160`, `196`) and a braille `alt` from the extension (`Accessibility.js:87-118`), which competes for the screen reader’s attention.
- The extension’s own `keyboardMoveInput` option is not enabled; the app’s manual Enter/Space handler is the only keyboard move path.

So accessibility is not absent — it is over-produced. A keyboard or screen-reader user gets a 64-button grid plus a duplicate table plus a form plus a list, and must traverse all of it. The old board had no accessibility extension, so this is a net improvement in semantics but a net regression in navigation cost.

### 1.5 What the old board did that the new one lost

Compared with `git show HEAD:apps/web/src/components/Board.jsx`:

| Capability | Old board | New board | Consequence |
| --- | --- | --- | --- |
| Square interaction | 64 native `<button>` squares (`HEAD:Board.jsx:233`) | SVG `<rect role="button">` + manual tabindex (`Board.jsx:103-121`) | Semantics are similar, but the old board only made squares focusable as buttons; both are heavy tab experiences. New adds `aria-pressed`. |
| `legalTargets` prop | Explicitly merged into `isTarget` (`HEAD:Board.jsx:219`) | Prop remains in the signature (`Board.jsx:69`) but is never read | **Dead API.** Any caller relying on externally supplied legal targets gets nothing. Current callers happen not to pass it, so the regression is latent. |
| Selected square | Explicit `selected-square` class (`HEAD:Board.jsx:233`) | Relies on cm Markers’ `framePrimary` auto-marker plus `aria-pressed` | Selection is visible only while cm’s input markers exist; there is no app-level selected class. |
| Last move / check / review tints | Explicit classes on each square (`HEAD:Board.jsx:233`) | Custom markers and `frameDanger` (`Board.jsx:250-274`) | Functionally equivalent, but implemented through cm markers; CSS must target `.marker-*`, not `.square.*`. |
| Drag ghost | Custom `.drag-ghost` following the pointer (`HEAD:Board.jsx:146-188`, `241`) | cm creates its own draggable SVG piece (`VisualMoveInput.js:236-255`) | Not lost; visually different. |
| Move animation | Custom slide animation (`HEAD:Board.jsx:104-115`, `236`, `263-264`) | cm animation (`Board.jsx:149`) | Not lost; timing is now 220 ms. |
| Promotion | Inline four-button picker (`HEAD:Board.jsx:243`) | cm `PromotionDialog` (`Board.jsx:326-333`, `368-376`) | New dialog is keyboard/focus-aware; old was simpler but app-owned. |
| Best-move arrow | Hand-drawn SVG with orientation mirroring (`HEAD:Board.jsx:198-212`, `240`) | cm Arrows `addArrow` (`Board.jsx:276-282`) | Equivalent; new arrow sprite styling comes from `/cm/arrows.svg`. |
| Orientation | Custom coordinate mirroring for drag/arrow (`HEAD:Board.jsx:17-18`, `78-85`, `199-204`) | cm `setOrientation` (`Board.jsx:189-193`) | Equivalent, and less custom math. |
| Right-click annotations | None | `RightClickAnnotator` | New capability. |
| Keyboard moves | None | Enter/Space on focused square (`Board.jsx:345-379`) | New capability. |
| Accessibility table/form/list | None | Accessibility extension | New capability, but over-produced. |
| **Dead API** | `legalTargets` honored | `legalTargets` ignored | Latent regression. |

### 1.6 Extension-specific defects and edge cases

1. **Annotations do not belong to a position.** In the draft review, I right-click-dragged `a1→a8`, then played `e2-e4`. The arrow remained on the board in the new position. `RightClickAnnotator` stores arrows/markers on the board instance and never clears them on `positionChanged`; the app never calls `getAnnotations`/`setAnnotations` or removes them on FEN change. In a review, annotations therefore leak from position to position. This can be useful for a deliberate "keep this idea visible" workflow, but there is no indication or clear-all. On touch devices there is no right-click path at all.
2. **`autoMarkers` is set to `framePrimary`.** The markers example uses `MARKER_TYPE.frame` (`markers-extension.html:56`); the validate-moves example uses `MARKER_TYPE.square` (`validate-moves.html:105`). The app’s blue frame is a valid choice, but it means "selected/being moved" is visually different from both documented examples. This is configurable, not broken.
3. **No `legalTargets` support.** As above, the prop is dead (`Board.jsx:69`). If the old review/caller contract is still relied on anywhere outside this tree, it will silently stop highlighting.
4. **`moveInputFinished` commits unconditionally.** The new handler at `Board.jsx:337-340` calls `commitMove` for any finished event unless a promotion is pending. cm fires `moveInputFinished` after a canceled input too (`README.md:222-224`; `VisualMoveInput.js:447-459`). `commitMove` catches the illegal move and resets, so this is not a crash, but it is an unnecessary board reset/snapshot on cancel and a possible source of a visible snap. The `validate-moves` example instead performs the app move inside `validateMoveInput` and uses `moveInputFinished` only for cleanup (`validate-moves.html:61-92`).
5. **No premove model.** Nothing in the app uses `event.animate = false` or a premove queue; `moveInputFinished` always commits. The package documents the opt-out for click premoves (`README.md:217-220`), but this app has no premove layer. If "premove-style edge cases" means queued moves in a live game, they are unsupported by design.
6. **Black-to-move puzzles are not oriented for Black.** `Board` accepts `orientation` and the review flips, but `PuzzleTrainingPage` renders `<Board ...>` at `puzzles.jsx:515` without an orientation. A Black-to-move puzzle therefore puts Black at the top; the board is still usable, but the user is solving from the opponent’s side.
7. **Async puzzle work outlives unmount.** The effect at `puzzles.jsx:158-177` clears hint/analysis state on puzzle change, but returns no cleanup. Navigating away while `streamAnalysis`, `requestHint`, `analyzePosition`, or a classification check is pending leaves those promises running and able to call `setState` after the component is gone. The board itself is cleaned up correctly (`Board.jsx:166-171`); the surrounding requests are not.
8. **Two appearance buttons on the puzzle page.** The session rail renders a `BoardAppearanceControl` at `puzzles.jsx:511`, and the board’s default `showAppearance` is true (`Board.jsx:69`, `400`), so the same gear appears twice. Measured: **2** `.board-appearance-trigger` controls. The training cockpit hides the in-board row (`styles.css:2397-2399`), but puzzles do not use that cockpit.
9. **Extension gaps are mostly intentional.** PieceRotation, HtmlLayer, AutoBorderNone, and Persistence are not registered. Persistence is explicitly not production-ready (`Persistence.js:11`). AutoBorderNone is unnecessary because the app already sets `BORDER_TYPE.none`. HtmlLayer is superseded by the custom overlay. PieceRotation is the only genuinely unused capability that could matter for tabletop/touch use.
10. **Cleanup on board unmount is good.** `board.destroy()` invokes extension destroy hooks; Markers removes its groups, Arrows removes its group, PromotionDialog clears its timers/live region, and RightClickAnnotator removes listeners. The only missing cleanup is app-level async work, not the board.

### 1.7 The five example targets

The explicit no-code constraint means the examples could not be installed into the app. They are behavior/setup targets, not separate npm packages. `cm-chessboard` is already installed at `8.15.4`; all five examples are implementations using it.

| Example | What it does | Current app vs example | Installation status |
| --- | --- | --- | --- |
| `extensions/arrows-extension.html` | Imports `arrows.css`, registers `{class: Arrows}`, adds arrows by type/from/to | App registers Arrows with a custom absolute sprite and uses `addArrow`/`removeArrows` (`Board.jsx:153`, `276-282`). Equivalent. | Not copied; behavior already present. |
| `extensions/markers-extension.html` | Registers Markers; second board uses `autoMarkers: MARKER_TYPE.frame`; adds custom markers | App registers Markers, uses `autoMarkers: framePrimary`, and has custom last-move/review types (`Board.jsx:40-44`, `152`, `262-274`). Equivalent, different auto-marker style. | Not copied; behavior already present. |
| `extensions/right-click-annotator.html` | Imports markers + arrows CSS; registers `{class: RightClickAnnotator}` | App registers RightClickAnnotator plus explicit Markers/Arrows (`Board.jsx:151-157`). Works on desktop. | Not copied; behavior present, but no touch and annotations persist. |
| `different-styles.html` | Uses `cssClass` themes and `pieces.file` variants | App uses one custom CSS class and seven piece sprites plus its own presets (`appearance.js:3-19`; `Board.jsx:28-36`). Equivalent capability. | Not copied; richer app-specific appearance UI exists. |
| `validate-moves.html` | Markers `autoMarkers: MARKER_TYPE.square`, RightClick, PromotionDialog, Accessibility `{visuallyHidden:true}`, `enableMoveInput(..., COLOR.white)`, moves in `validateMoveInput` | App has all the pieces, but uses `framePrimary`, all Accessibility outputs, no side lock, and commits on `moveInputFinished`. App also has dead `legalTargets`. | Not copied; closest match, with behavioral differences above. |

**Bottom line on "install":** the examples cannot be installed without changing code, which the task forbids. The app already contains most of their behavior; the differences are configuration and lifecycle, not missing packages. They should be treated as acceptance specs for the board work item, not as five separate installs.

---

## 2. Puzzles

### 2.1 Loading

- `PuzzleTrainingPage` initializes `publicPool` from `readWoodpeckerPool()` (`puzzles.jsx:56-59`). For `mode === 'puzzles'`, it uses the saved pool as-is; for Woodpecker it removes served keys.
- If the pool is empty (or refresh requested), it calls `fetchPublicPuzzles(24)` (`puzzles.jsx:80-115`), normalizes, shuffles, saves, and reports `Loaded 24 public positions…` (`104-108`).
- The server fetches `https://lichess.org/api/puzzle/batch/mix?nb=24` and returns the puzzle’s full `solution` array (`apps/api/src/server.js:187-205`). The sample response contained 3–5 ply solutions.
- The page displays `One-Move Tactics.` (`puzzles.jsx:472`) and the daily plan simultaneously calls the same mode `Two-move tactics` (`apps/web/src/state/insights.js:81`). These labels contradict each other.
- The puzzle’s Lichess rating is sent by the server (`server.js:201`) but never stored in the normalized position and never used to filter or match the training rating. The sampled pool ranged roughly 1274–1561 while the user’s training rating was 1500; the pool is effectively random by difficulty.

### 2.2 Solution model: one user move, no opponent replies

`normalizePublicWoodpeckerPuzzles` (`apps/web/src/state/training.js:44-92`) is the decisive code:

- It requires `puzzle.solution[0]` and `game.pgn` (`training.js:46`).
- It sets `const answerUci = puzzle.solution[0]` (`training.js:51`) and never stores `solution.slice(1)`.
- The returned position contains one `san`, one `uci`, one `answerUci` (`training.js:75-89`). There is no `line`, `replies`, or `expected` field.
- The UI compares one move: `move.lan === current.answerUci || move.san === current.classification?.bestMove` (`puzzles.jsx:421`).
- On match, it immediately calls `complete(current, true, …)` and `beginSolutionAnalysis(nextFen, move.san, move)` (`puzzles.jsx:426-429`). There is no "now the opponent replies with X" step.
- After completion the board becomes an exploration board: `boardOnMove` is `exploreMove` (`puzzles.jsx:476-484`), which lets the user move either side and re-runs Stockfish. The puzzle’s remaining solution is never played or required.

So the model is **single move + free analysis**, not a fixed two-move line and not a full sequence. This is why a Lichess puzzle whose solution is `f6f2 g1h1 f2f1 d1f1 f8f1` is treated as solved when the user plays `f6f2`; the user never has to find the follow-up.

### 2.3 Wrong move and opponent replies

- A wrong move calls `noteIncorrectAttempt` (`puzzles.jsx:224-272`). It displays the attempted position, asks Stockfish to classify the drop, and sets feedback to `incorrect` (`puzzles.jsx:431-434`).
- `attemptReview` keeps the wrong position on the board (`displayedFen` at `puzzles.jsx:485-489`), so the user sees what they played and can read “You played X… Try a different move.” But `boardOnMove` becomes `undefined` when `feedback` is set (`puzzles.jsx:476-484`). The board is not interactive until the user presses **Try again**, which remounts the board at `current.prevFen` (`puzzles.jsx:515`, `boardRevision`).
- The engine’s `bestReply` after the wrong move is displayed as a label (`attemptReview.bestReply`, `puzzles.jsx:236-237`), but it is never played. There is no opponent turn.
- Training/Blunder Fix has a different retry path: `canRetryTraining` makes the board interactive and `displayedFen` returns to the start (`puzzles.jsx:475-490`), allowing direct retry. Puzzles do not. This inconsistency is visible if the user moves between modes.
- If the wrong-move evaluation fails, the catch path sets `attemptReview.status = 'ready'` with no type (`puzzles.jsx:267-271`); the user still sees a generic incorrect message. The UI does not surface the engine failure as the reason.

### 2.4 Completion

`complete` (`puzzles.jsx:290-299`) does four things:

1. records elapsed time,
2. plays sound,
3. sets `acceptedType` and `ratingGain` (+12 for a first solve),
4. calls `onAttempt(candidate, safe, elapsed, mode)` and sets `feedback`.

`onAttempt` is `recordTrainingAttempt` in `main.jsx:326-337`; it updates the rating, attempts, solved keys, and solve times. It does **not** create a review, save a game, or navigate.

The completion UI (`puzzles.jsx:515`) then shows:

- a success line,
- a generic “Why it works” paragraph from `solutionExplanation` (`puzzles.jsx:30-35`),
- a “Best line” rendered from the solution move plus Stockfish’s best defence (`bestLine` at `puzzles.jsx:493-496`),
- an inline `Engine check` panel with evaluation,
- optional “Set up a provider” / written-explanation CTAs,
- **Next position** as the only primary action.

There is no “Review this game”, “Save this line”, “Practice the continuation”, or “Open analysis” action. `onReview` is only used in the empty state (`puzzles.jsx:515`, bottom branch). This confirms the user’s report: finishing a puzzle does not lead into the review/learning architecture.

### 2.5 Why a hint cannot exist yet — and why that premise is too strong

A hint **can** exist; the data is present. The blocker is product wiring:

- The known answer is `current.answerUci` (`puzzles.jsx:148`, `421`), and the position/theme are available. A local ladder (theme → piece → square) would not need AI.
- The server even has a local hint endpoint: `POST /api/coach/hint` returns a generic local hint without a provider (`apps/api/src/server.js:443-453`). The default coach config is `provider: 'local'` (`apps/web/src/state/library.js:202`), so the request would succeed without Ollama/OpenAI.
- But the UI never calls it unless `onAIFeatureRequest('puzzleHints')` returns true (`puzzles.jsx:515`, hint button). That function opens the AI onboarding modal when setup is incomplete (`main.jsx:232-235`); it returns false the first time. The button label is `Set up OpenCoach`, not `Hint`.
- After setup, if hints are disabled, the label is `Enable clues in Settings` and clicking only navigates to settings. Only when AI is enabled and `features.puzzleHints` is true does the button call `requestHint` (`puzzles.jsx:178-193`).
- The local hint itself is intentionally vague: “Look for the piece with the most active options…” (`server.js:453`). For a user, that reads as filler, not a hint.

So: **there is no useful hint affordance**; there is a hidden generic local hint behind an AI setup gate. The fix is not a new model — it is a first-class hint control with a local ladder, independent of AI onboarding.

### 2.6 Why long lines fail

The direct answer is `training.js:46-51`: only `puzzle.solution[0]` is retained. Everything after the first ply is dropped before the UI sees it. The server sends the whole array, so the loss is in the client normalizer, not the upstream API.

Consequences:

- A 5-ply Lichess puzzle is marked solved after one move.
- No opponent reply is ever played; the “best defence” is a Stockfish label, not the puzzle’s scripted reply.
- The “Best line” panel can show only the first user move plus an engine reply; it is not the puzzle’s line.
- The generic “Why it works” text often has no matching theme (e.g. a `deflection/middlegame/long/mateIn3` puzzle falls through to “It is the strongest move Stockfish found”).
- The only real multi-move construct in the code is Blunder Shield’s two candidate moves (`puzzles.jsx:149-153`, `437-444`), which is a one-decision choice, not a puzzle sequence.

### 2.7 Puzzle layout and the fold

At 1440 × 900:

- board is 642 × 642,
- board top is 502 px,
- board bottom is 1144 px,
- 244 px of the board is below the viewport.

At 390 × 844 (fresh load):

- board is 312 × 312,
- board top is 659 px,
- board bottom is 971 px,
- the coach/feedback rail starts below the board, around 989 px, i.e. entirely below the viewport.

So on a phone the user scrolls down to the board, plays a move, and must scroll further to see the feedback. On a laptop they either scroll or see only the top of the board. The compact cockpit CSS (`styles.css:2375-2398`) is applied only when `mode === 'training'` adds the `training-cockpit` class (`puzzles.jsx:515`). Puzzles, Woodpecker, Shield, and Conversion do not get it.

The page also uses a large hero and rating block before the board (`puzzles.jsx:515`), which accounts for the 500–660 px top offset.

---

## 3. Import

### 3.1 Every path that brings games or positions in

| Path | UI | Code | Destination |
| --- | --- | --- | --- |
| Play moves on the draft board | Review → New game → board | `DraftReviewWorkspace` move state, `review.jsx:136-157`; `onReview(draftPgn)` at `149` | `requestReview` → library |
| Paste PGN | Review → Import PGN → Paste PGN textarea | `review.jsx:155`; textarea updates `importPgn` and `pgn`; `onReview(importPgn)` | `requestReview` → library |
| Connected account games | Review → Import PGN → Connected accounts → Fetch games | `ImportGamesPanel` `review.jsx:1050-1104`; `importPublicGames` `review.jsx:1072`; API client `api/client.js:155-158` | batch or single review → library |
| Account rating sync | Settings → Accounts → Add account | `RatingAccountsSettings` `rating-accounts.jsx:15-101`; `addAccount` `account-sync.js:346-360`; `syncAccount` `228-279`; `syncChesscom` `102-131`; `syncLichess` `166-187` | `ratingCache` only — **not** the game library |
| Legacy multi-game PGN endpoint | None in the current UI | `POST /api/import/pgn` `apps/api/src/server.js:157-165` | No web caller |
| Lichess study import | Openings → Lichess study library | `openings.jsx:149`, `316` | Opening chapters, not games |
| Open an existing review | Dashboard / Library | `main.jsx:387`, `391` | Review state, not a new import |

There is **no file upload, drag-and-drop, or file picker** for PGNs in the review screen. The only file inputs in the app are settings backup/import (`settings-data.jsx:80`) and bar editor (`bar-editor.jsx:95`). "Import PGN" means "paste text", which is a label/expectation mismatch.

### 3.2 Why adding an account does not auto-import

The chain is explicit:

- `addAccount` commits the account, then enqueues `syncAccount(account.id, { force: true })` (`account-sync.js:346-360`). The comment says "Start the import immediately", but the task is a **rating** sync.
- `syncAccount` calls `syncProvider` (`account-sync.js:189-192`), which calls `syncChesscom` or `syncLichess`. Those functions read public stats, monthly archives, and rating history, and return a cache entry (`account-sync.js:119-130`, `175-186`). They never call `importPublicGames`, never create a library item, and never call `reviewAndSave`.
- The account UI itself says: "read-only", "To draw rating history, the app reads public monthly game archives; it never saves those games." (`rating-accounts.jsx:62-64`).
- The game import panel is a separate component with its own `selectedId`, `games`, `busy`, and `fetchGames` (`review.jsx:1050-1076`). It is mounted only when the user opens Import and switches to Connected accounts (`review.jsx:155`). Nothing subscribes it to account-add events.
- `trainingLibraryFor` only filters **already saved** library items by account (`training-accounts.js:28-36`); it is not an importer.

Observed in the isolated browser:

- Add `thibault`: `Add account` completed in ~525 ms; sync finished in ~6 s; top bar changed to `thibault 1854 · Rapid`; `ratingCache` had one entry; **library length was 0**.
- Open Review → Import PGN → Connected accounts: the account was listed, but the panel said “Pick an account above, then fetch its recent public games” and offered **Fetch games**. No games were auto-fetched or queued for review.

So a connected account is connected for ratings, not for game import. The user must repeat the account selection in a different surface and explicitly fetch.

### 3.3 Old/new duplication and contradictions

- **Old UI, still in Git history:** `git show HEAD:apps/web/src/components/review.jsx:1050-1076` has a free-text Platform/Username/Games form inside `ImportGamesPanel`. The current working tree replaced that with the connected-account picker (`review.jsx:1050-1104`). If the user is still seeing a Username field inside Import, they are on an older bundle; the current source does not render one there. But the current flow still asks for the username once in Settings, so the "type a username" feeling survives.
- **Two network architectures:** rating sync talks **directly** from the browser to `api.chess.com` / `lichess.org` (`account-sync.js:77-90`, `102-131`, `166-187`). Game import goes through the local API proxy (`api/client.js:155-158`; `server.js:289-348`). They have different CORS rules, different timeouts, different error messages, and different data shapes.
- **Two stores:** ratings live in `openchesscoach.ratingCache`; games live in `openchesscoach.library` (with IndexedDB primary, `library.js:82-160`). `training-accounts.js` joins them only by `importSource` + `username` on already-saved games.
- **Two labels for the same account:** top bar says “Connect account” / rating pill; Import says “Connected accounts” / “Manage accounts”; Settings says “Connect public usernames” and “read-only”. A user can reasonably read “connected” as “games are here”.
- **Dead legacy endpoint:** `POST /api/import/pgn` supports splitting multi-game PGNs and replaying them (`server.js:157-165`), but no client calls it. The current paste path sends the whole text straight to `/api/review`. This is leftover architecture that suggests an older upload/batch design.
- **Misleading comment:** `account-sync.js:356-357` says the import starts immediately; it starts only rating history. This is exactly the kind of comment that lets the split persist unnoticed.

### 3.4 PGN paste journey

Observed on `http://127.0.0.1:5000/review` with a four-ply PGN:

- Click `Import PGN`; modal opens with Paste PGN / Connected accounts.
- Paste and click `Start review`; button becomes `Analyzing…` within ~0.9 s.
- No progress, percentage, queue position, or cancel control is shown.
- Two `POST /api/review` requests returned `503`.
- After **89,182 ms**, the modal remained open and displayed `Engine exited`; the page behind also showed `Engine exited`.
- Library length stayed 0.

The client retries a 503 once after 700 ms (`api/client.js:50-61`), then gives up. The modal is not closed on failure, there is no “Try again” button distinct from `Start review`, and the error is duplicated in two places. A user cannot tell whether the app is still working, has failed, or will retry.

### 3.5 Batch import

`runReviewBatch` (`main.jsx:273-324`):

- fetches `/api/health` to choose concurrency (2–3),
- runs up to that many games,
- tracks `done`, `skipped`, `failed`, `active`,
- catches per-game errors and increments `failed` without retaining the error (`main.jsx:311-312`),
- leaves the user on the draft review screen; it does **not** set `review`, navigate to the library, or show a result list with links.
- `ImportGamesPanel` shows a progress line and a “Stop after active games” button (`review.jsx:1102`), then disappears when the modal closes.

So “Review all” is a background job with no destination. The only way to see results is to remember to open Library. Failed games are indistinguishable by cause.

---

## 4. Browser friction walkthrough

All journeys used isolated browser contexts (no personal storage) and the running app. Timings are wall-clock from the script, not network waterfalls.

### (a) First launch → first puzzle solved

1. Load `/` at 1440 × 900: ~819 ms to network-idle; dashboard shows “Two-move tactics”, “No puzzle saved yet”, and a `Start with tactics` button.
2. Click Puzzles: public pool loads in ~1.36 s; 24 positions loaded; no console warnings.
3. First puzzle is a Black-to-move Lichess position; the board is 642 px, starts at y=502, and extends 244 px below the viewport.
4. The hint control reads **Set up OpenCoach**, not Hint. Clicking it would open AI onboarding, not a clue.
5. Solving the first solution move: board shows last-move markers, check frame, +12 rating, success text, “Why it works”, and an inline Engine check.
6. Engine check fails: `This origin is not allowed.` on 5199; on 5000 the stream returns 200 then `Engine exited`.
7. The board remains fully below the fold after scrolling to the feedback; there is no “next lesson” or “review” CTA — only **Next position**.
8. Console: one 403 network error on 5199; no React warnings. Network: `/api/puzzles/public` 200, `/api/analyze/stream` 403 (5199) or 200-with-error-event (5000).

**Friction:** large non-board preamble, hint label, board below fold, analysis failure, no learning handoff.

### (b) Add an account → first reviewed game

1. Settings → Accounts: form has Provider, Label, Tag, Public username, Add account. Copy says “Account ratings · read-only” and “never saves those games”.
2. Add `thibault` (Lichess): row appears immediately, top bar says `Syncing thibault…`; Add/Refresh disabled. ~6 s later: `thibault 1854 · Rapid`, `Last synced just now`, cache has one entry.
3. Library remains empty; no toast or CTA says “now import your games”.
4. Review → Import PGN → Connected accounts: account is present, but the empty state says “Pick an account above, then fetch its recent public games.” A separate **Fetch games** click is required.
5. Fetch one game: ~2.5 s; list shows `alhamaoee vs thibault`, `0-1 · Lichess`, `Review this game`. Library length 0 until review is clicked.
6. Click Review this game: modal closes, Review screen switches to `Analyzing…`, then `write EPIPE` within ~2.5 s. No review is saved.

**Friction:** three-surface flow (Settings → Review → Import), duplicate account selection, no auto-import, failure with no explanation.

### (c) Paste a PGN → review

1. Review → Import PGN → textarea. The label says Import PGN, but there is no file picker or drop zone.
2. Paste `1. e4 e5 2. Nf3 Nc6`, Start review.
3. `Analyzing…` for ~89 s with no progress/cancel. Two 503s. Modal stays open with `Engine exited`.
4. Library stays empty. The board behind is still the initial position; the pasted PGN is not shown on the draft board.
5. No retry-specific action; `Start review` is the only button. The modal can be closed, but the error then disappears with it.

**Friction:** unbounded wait, no cancellation, failure not recoverable in place, no indication whether the PGN was parsed.

### (d) Finish a puzzle → try to learn from it

1. Solve the first move: success, rating, generic “Why it works”, inline Engine check.
2. Engine check errors. The “Best line” is just the one move (plus a failed reply).
3. No link to the source game, no “open review”, no “save this position”, no “show the full Lichess line”. The source line is plain text (`Lichess Blitz · player vs player · Puzzle ID`), not a link.
4. The only forward action is **Next position**. The library and review screen are separate destinations; nothing carries the puzzle context.
5. If the user navigates to Review and pastes the source PGN, they must find it themselves and re-run the failing engine.

**Friction:** the completion state is a dead end for learning; it celebrates and moves on.

### (e) Change board theme or pieces and keep playing

1. Puzzle page has **two** “Board appearance” gear buttons (one in the rail, one under the board).
2. Open one: presets Classic Green / Ocean Blue / Walnut / Custom; piece set Classic / Celtic / Fantasy / Chessnut / Kiwen Suwi / RhosGFX / Merida.
3. Choose Celtic: the piece `<use href>` changes to `celtic.svg#wr`, the local storage key updates, the board keeps the same position and puzzle heading; no console errors or 404s.
4. The appearance popover is readable and the board stays playable.

**Result:** this journey works. The only friction is the duplicate control and the fact that the board is still below the fold.

### (f) Top bar and search mid-task

1. On a puzzle, click Search (or Ctrl K): palette opens with pages, groups, and actions (`Analyse a new game`, `Practise this mistake`, `Edit folders`, `Customise top bar`). Focus is in the combobox; Escape closes it.
2. Click Review in the top bar: it opens a flyout (`Game library`, `Chess DNA`, `Leaderboard`, `Edit folders`) rather than navigating directly. A second click is required.
3. Click the brand/home, then Puzzles: the page remounts at **Position 1** of the same saved pool. In-progress selection/feedback is lost; solved progress is retained.
4. There is no “you have an unsolved puzzle” guard or resume chip.
5. On mobile, the top bar collapses to brand + `...` + search/gear/trophy icons; navigation labels are hidden until the menu opens.

**Friction:** two-step top-bar navigation, no task resume, no unsaved-state warning.

### (g) Narrow window and touch emulation

Fresh 390 × 844 context:

- No horizontal overflow (`scrollWidth = 390`).
- Board is 312 × 312 at x=39, y=659 — bottom at 971, below the 844 viewport.
- Top bar has no labels; only the brand and icon buttons.
- Tap solve works: tapping the from/to squares produced the correct solution, +12 rating, and the same engine error.
- The hidden Accessibility move form’s `Make move` button is only 6 px high (visually hidden), but it is still in the tab order.
- Right-click annotation has no touch equivalent.

Live resize from 1440 → 390 (same page, no reload):

- Board remains 642 px; `scrollWidth` 681; horizontal overflow ~291 px.
- The board is clipped at the right edge; the page is visibly broken.
- Reload at 390 fixes it (312 px).

**Friction:** fresh mobile layout is usable but scroll-heavy; live resize is broken; touch cannot annotate.

---

## 5. Ranked findings and proposed work

Severity: **P0** blocks the core loop; **P1** causes a dead end or loss of trust in normal use; **P2** adds repeat friction; **P3** polish/consistency.

| # | Severity | Finding | Root cause in one line | Rough size |
| --- | --- | --- | --- | --- |
| 1 | **P0** | Analysis/review fails in both running origins: 5199 returns 403; 5000 returns `Engine exited` / `write EPIPE`; health says available with 0 workers. | The API health check tests binary existence, not a live worker, and the dev origin allowlist does not include 5199; the child engine exits immediately. | Medium |
| 2 | **P0** | Lichess puzzle lines are silently cut to the first move; long puzzles cannot be solved as intended. | `normalizePublicWoodpeckerPuzzles` stores only `solution[0]` (`training.js:46-51`) and the submit path accepts one move. | Large |
| 3 | **P1** | Live window shrink leaves the board at its loaded width and causes horizontal overflow. | Grid item `min-width:auto` + cm inline width becomes the min-content floor; mobile rules do not reset it (`styles.css:2013-2027`). | Small–Medium |
| 4 | **P1** | Finishing a puzzle has no path into review/learning; the only CTA is Next. | Completion updates progress and starts an inline engine check, but never saves a review or navigates (`puzzles.jsx:290-299`, `515`). | Medium |
| 5 | **P1** | A connected account does not bring games; import is a separate manual fetch/select. | `addAccount` only enqueues rating sync (`account-sync.js:346-360`); game import is a separate panel and API path (`review.jsx:1050-1104`). | Large |
| 6 | **P1** | Review failure is a 90-second dead end: no progress, cancel, or in-place retry. | `requestReview` waits up to 300 s and retries one 503 after 700 ms; the modal stays open and only shows the final error (`api/client.js:50-61`, `review.jsx:155`). | Medium |
| 7 | **P1** | Puzzle board and feedback are below the fold on laptop and phone. | Large hero/rating block + 642 px board at 1440×900; compact cockpit CSS is gated to `training` only (`puzzles.jsx:515`, `styles.css:2375-2398`). | Medium |
| 8 | **P1** | Hint is invisible or useless: button says “Set up OpenCoach”; local hint is generic. | Hints are gated behind `onAIFeatureRequest` / AI settings (`puzzles.jsx:515`), despite a local `/api/coach/hint` route (`server.js:443-453`). | Small |
| 9 | **P1** | Keyboard/screen-reader users face 64 tab stops plus duplicate hidden table/form/list. | Every square gets `tabindex=0`/`role=button` (`Board.jsx:110-119`) while Accessibility also emits full alternate representations (`Board.jsx:155`). | Medium |
| 10 | **P2** | “Review all” saves games but leaves the user on the draft; failures have no reasons or links. | Batch writes the library and counts errors, but never sets `review` or navigates; per-game errors are swallowed (`main.jsx:273-324`). | Medium |
| 11 | **P2** | Right-click arrows/markers persist across position changes; touch has no annotation path. | `RightClickAnnotator` owns annotations per board instance; app never clears on FEN change; it listens to mouse events only (`RightClickAnnotator.js:53-64`, `111-160`). | Small–Medium |
| 12 | **P2** | Wrong-move retry is inconsistent: puzzles require “Try again”; training allows direct retry. | `canRetryTraining` only applies to `mode === 'training'`; puzzle board is disabled while feedback is set (`puzzles.jsx:475-490`). | Small |
| 13 | **P2** | “Import PGN” has no file upload/drop; legacy `/api/import/pgn` is unused; old username form remains in history. | Current UI only pastes text (`review.jsx:155`), while the old multi-game endpoint (`server.js:157-165`) and old panel (`HEAD:review.jsx:1050-1076`) were left behind. | Medium |
| 14 | **P2** | Black-to-move puzzles always render White at the bottom; no puzzle flip control. | `PuzzleTrainingPage` never passes `orientation` to `Board` (`puzzles.jsx:515`); only review has a Flip button (`review.jsx:607`). | Small |
| 15 | **P2** | Puzzle async work is not aborted on unmount. | The reset effect (`puzzles.jsx:158-177`) returns no cleanup; stream/hint/analyze promises can resolve after navigation. | Small |
| 16 | **P3** | Conflicting labels: “Two-move tactics” vs “One-Move Tactics”; two Board appearance gears; “Connect account” vs “Connected accounts”. | Different components own copy and controls without a shared naming model (`insights.js:81`, `puzzles.jsx:472`, `puzzles.jsx:511`, `Board.jsx:400`). | Small |
| 17 | **P3** | Dead board API and unused extensions: `legalTargets` and `selected` are not honored; PieceRotation/HtmlLayer/AutoBorderNone/Persistence are unregistered. | Migration left old props in the signature; extension set was chosen narrowly; some omissions are intentional (`Board.jsx:69`). | Small |
| 18 | **P3** | `moveInputFinished` commits even after cancellation; possible snap/reset. | The handler commits on every finished event unless promotion is pending (`Board.jsx:337-340`), while cm fires finished for canceled input too. | Small |

### Grouped work items

#### W1 — Make analysis truthful and reachable (P0)

- Fix the Stockfish child lifecycle/diagnostic path; log the first stderr/exit reason and expose it in `/api/health`.
- Change `engine.available` to mean "initialized worker exists" (or add `ready`), and disable/annotate Start Review while it is false (`engine.js:387-397`, `server.js:78-81`).
- Make the 5199 dev origin work (set the API’s `WEB_PORT`/`ALLOWED_ORIGINS` to match Vite, or proxy without a mismatched origin).
- Add cancellation and a bounded progress state to review/import requests; surface the actual failure and a retry in the modal.
- **Size:** medium. This unblocks W2/W4/W5 verification.

#### W2 — Implement a real puzzle line (P0)

- Preserve `puzzle.solution` (all plies), not just `solution[0]`, in `training.js`.
- Model `userColor`, `expectedIndex`, scripted opponent replies, and per-ply validation.
- On correct user move, play the Lichess opponent reply; on correct final move, complete.
- On wrong move, show the branch but allow direct retry without a full remount where possible.
- Add a hint ladder (theme → piece type → from-square → destination) that does not reveal notation on the first step.
- Save a compact puzzle attempt/review object so completion can hand off to review.
- **Size:** large.

#### W3 — One import pipeline and a clear account model (P1)

- Decide one contract: “connecting an account fetches recent games and queues them for review” or “account is ratings-only; import is separate”. Make copy, health, and navigation match.
- If auto-import is chosen, have `addAccount` call the existing `importPublicGames` and create pending library entries; show a progress row with retry.
- Unify the browser-direct rating fetch and the API-proxy game fetch behind one client, or document why they differ.
- Add PGN file picker and drag/drop; either wire `/api/import/pgn` or remove it and the old HEAD panel.
- After batch review, navigate to Library or show a result table with links and failure reasons.
- **Size:** large.

#### W4 — Board integration hardening (P1)

- Add `min-width: 0`/intrinsic-width fixes to `.puzzle-content` and `.training-board`, and verify live 1440→390 resizing, not just fresh mobile loads.
- Clear annotations on position change (or make them explicitly position-scoped); add a touch long-press alternative or hide the affordance on touch.
- Reduce tab stops: use a roving tabindex/arrow-key grid instead of 64 `tabindex=0` buttons; choose either the custom keyboard handler or `Accessibility.keyboardMoveInput`, not both.
- Remove or restore `legalTargets`; remove unused `selected` if no caller needs it.
- Exercise promotion, drag, orientation flip, and cleanup in a browser acceptance script.
- **Size:** medium.

#### W5 — Puzzle cockpit and learning handoff (P1)

- Apply a compact cockpit layout to Puzzles/Woodpecker/Shield/Conversion, not just Blunder Fix; keep the board and coach visible without scrolling at 1440×900 and 390×844.
- After completion, offer “Review this game / Save line / Practice continuation” in addition to Next.
- Add a puzzle “Flip board” control and default orientation to the side to move.
- Fix the daily-plan label (“Two-move tactics” → one-move or, after W2, the real format).
- Remove the duplicate appearance gear on puzzle pages.
- **Size:** medium.

#### W6 — Feedback, labels, and async hygiene (P2/P3)

- Return per-game errors from batch review and show them.
- Add cleanup/AbortControllers for hint/analysis/classification on unmount.
- Make the hint button a first-class “Hint” control independent of AI setup.
- Align “Connect account”, “Connected accounts”, and “Manage accounts”; add a pointer from account sync to game import.
- Add a clear-all for annotations and an “unsaved task” prompt/resume chip for puzzle navigation.
- **Size:** small–medium.

### Suggested order

1. **W1** first: without a truthful engine, no amount of board/puzzle polish can be validated.
2. **W2** next: it changes the product’s core promise and the meaning of “solved”.
3. **W4 + W5** together: board resize/accessibility and the puzzle cockpit are the visible jank users feel immediately.
4. **W3**: the import split is architectural and will take longer; do it after the analysis/puzzle contracts stabilize.
5. **W6** continuously as cleanup.

---

## 6. Evidence and limitations

- **Read:** `cm-chessboard` README and extension source; current `Board.jsx`; `HEAD:Board.jsx`; `puzzles.jsx`; `training.js`; `account-sync.js`; `review.jsx`; `main.jsx`; `rating-accounts.jsx`; `training-accounts.js`; `server.js`; `engine.js`; `styles.css`; `insights.js`; the five example HTML files.
- **Driven:** isolated Playwright Chromium contexts at 1440×900 and 390×844; public Lichess puzzles; real click/tap solves; account add with `thibault`; connected-game fetch; PGN paste; theme switch; tab traversal; live resize; search and top-bar navigation.
- **Not driven:** promotion dialog, review flip, drag on touch, a successful full review (blocked by the engine failure). These are called out above rather than claimed as passing.
- **No application changes:** only `docs/UX_AUDIT.md` was added. No commit was made.
- **Environment caveat:** the 5000/5199 failures are observed in this checkout today. They may be due to how the two processes were started, but the UI behavior around them — health says available, no progress, 90-second modal — is a product issue regardless of the underlying engine cause.
