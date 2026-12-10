# OpenChessCoach — UI & UX Design Guide

OpenChessCoach is a local-first chess workspace built for long, focused study and coaching sessions. The interface should feel like a precision workspace with an encouraging coach: compact and tool-like where you analyze, calmer and better-margined where you read or configure, with the chessboard always commanding the room.

---

## 1. Layout Density, Breathing Room & Grouping

- **Adaptive density by screen type**
  - **Board & analysis screens** (`Analysis Board`, `Game Review`, `Puzzles`, `Sparring`, `Opening Drills`): compact, tool-like density so moves, engine lines, eval graphs, and coach feedback fit with minimal scrolling.
  - **Overview, report & setup screens** (`Dashboard`, `Insights`, `DNA`, `Report Card`, `Courses`, `Account`, `Settings`): balanced, comfortable spacing so long-form stats and controls breathe.
- **Viewport width & margins**
  - **Interactive workspaces (boards, charts, tables)**: edge-to-edge layout with thin outer padding so the board and helper rail get maximum usable width.
  - **Reading, account & settings pages**: centered content column with clear side margins on wide monitors so eye travel stays comfortable.
- **Grouping & containers**
  - Default to a **flat canvas separated by 1px hairline dividers** (`--occ-line`) for scanning speed.
  - Reserve **boxed cards** (`--occ-tile` + 1px border) selectively for clickable items, key callouts (such as the Coach bubble), and distinct report sections.
- **Visual hierarchy (hero focus)**
  - On every board screen, **one obvious hero area (the chessboard)** dominates roughly **65–75% of the screen**. Secondary tools stay quiet and tucked cleanly beside it.

---

## 2. Navigation, Panels, Overlays & Mobile Behavior

### Desktop Navigation (`> 768px`)
- **One Viewport, One Navigation Axis**: render only the active desktop navigation shell; never mount the mobile bottom tab bar on desktop, and never stack a top bar and sidebar together.
- **Blessed default + switchable shells**: keep Style Studio's switchable shells (`sidebar`, `rail`, `topbar`, `dock`, `editorial`) working as a supported feature, with **Left Sidebar + `Ctrl+K` Command Palette** as the primary default experience.

### Board-Screen Helper Panels
- **Game Review & Analysis Board**: use a **fixed single right rail** with clean tabs (e.g., Review / Moves / Engine / Insights) so the board never shifts or resizes when tabs or engine output update.
- **Puzzles & Sparring**: use a **simpler, collapsible side rail** so players can focus on the board with minimal clutter.

### Secondary Actions & Overlays
Match the container to the job:
- **Center modal / pop-up** (`Esc` closes and returns to the exact board position): fast commands and quick inputs — `Ctrl+K` Jump-to palette, PGN paste/import, quick confirmations.
- **Slide-over right drawer**: live board, engine, or appearance tweaks where keeping the board visible on the left lets you preview changes immediately.
- **Dedicated full page**: heavy settings, piece-set management, Style Studio, and deep reports (`Settings`, `DNA Deep Reports`, `Insights`, `Account`).

### Mobile Behavior (`<= 768px`)
- **Zero desktop chrome**: physically unmount desktop headers, sidebars, rails, and docks on mobile viewports.
- **Home, overview & menu screens**: show `MobileBottomNav` plus the swipe-up **More** sheet for secondary pages.
- **Active board screens (strict full-screen focus)**: whenever actively reviewing a game, solving puzzles, sparring, or analyzing on mobile, **physically hide/unmount the bottom tab bar** and provide only a minimal Back button so the board and move/coach controls own the full screen.

---

## 3. Motion, Feedback States & Coach Expression

### Motion & Transitions
- **Instant where speed matters**: zero animation lag on keyboard navigation, arrow-key move stepping, tab switches during review, and `Ctrl+K` command palette toggling.
- **Smooth where tactile**: reserve subtle, purposeful transitions (`150–250ms`, animating `transform` and `opacity` only) for mobile swipe sheets, slide-over drawers, and smooth piece glides.
- **Exits & reduced motion**: exits are crisp/instant. Hover states live strictly inside `@media (hover: hover) and (pointer: fine)`; `:focus-visible` rings are never gated. `prefers-reduced-motion` removes transforms, entrances, and autoplay-driven transitions.

### System Feedback & States
- **Loading & Stockfish analysis**: show a quiet inline progress bar or muted status line right inside the active rail or control — never shift layout or block the board.
- **Quick confirmations** ("Saved", "Copied FEN", "Game imported"): use a small, non-blocking corner toast that auto-dismisses.
- **Errors** (invalid PGN, failed rating sync, offline engine): render a clear inline error state right where the failure happened with an explicit **Retry** action. Avoid intrusive full-screen alerts.

### Move & Coach Feedback
- **Encouraging & expressive**: use clear, high-contrast board highlights, upbeat micro-celebrations on puzzle streaks or brilliant moves (`!!`), and legible, expressive Coach callouts.
- **Never color alone**: every move classification pairs color with its shared symbol glyph and readable text or `aria-label`.

---

## 4. Visual Tokens, Typography & Theming Consolidation

### Canvas Tokens
Defined on `.occ` in `apps/web/src/navigation.css`; all pages consume them.

| Role | Token | Value |
| --- | --- | --- |
| canvas | `--occ-bg` | `#0f1311` |
| surface | `--occ-tile` | `#151b18` |
| raised surface | `--occ-tile-2` | `#1a231e` |
| hairline | `--occ-line` | `#232d28` |
| strong hairline | `--occ-line-strong` | `#2f3d35` |
| text | `--occ-text` | `#ecefe9` |
| muted text | `--occ-muted` | `#9aa59e` |
| accent | `--occ-mint` | `#8fd6a8` |
| warning | `--occ-warn` | `#f0b955` |
| error | `--occ-error` | `#ff8a7a` |

### Shape & Edge Treatment
- **Two radii**: `--occ-radius-tile: 20px` for surfaces, `--occ-radius-control: 12px` for controls, rows, and inputs. Capsules (`999px`) are reserved for counts and status pills; circles (`50%`) for avatars and classification glyphs.
- **Flat hairline edges**: every surface uses a `1px` hairline border plus a flat fill. Avoid diffuse drop shadows and border-plus-shadow stacking.
- **Square board**: the chessboard always keeps square (`0px`) corners so clipped edge squares never distort.

### Typography
- **Display**: `Fraunces` (`--font-display`) for page titles, card headlines, and headline numerals (weight `500–600`, tracking `-.01em` to `-.015em`).
- **Body & Mono**: interface sans at `12.5–14px`; monospace strictly for SAN notation, FEN strings, and clocks.
- **Eyebrows**: `10.5px`, weight `600`, `letter-spacing: .14em`, uppercase, muted.
- **Tables & numbers**: all figures use `font-variant-numeric: tabular-nums` and right-align in tables; labels left-align. Hairlines separate rows instead of loud alternating fills.

### Style Studio & Consolidation Direction
- Keep existing Style Studio themes, shells, and densities functional without breaking them.
- **Consolidate toward flat simplicity on new UI**: build new components cleanly with `--occ-*` tokens and flat hairline surfaces rather than adding heavy backdrop blur, custom glass layers, or one-off decorative styles.

### Accessibility
- Every icon-only control carries an explicit `aria-label`; visible actions use real text.
- Touch/click target minimums: primary actions `48px`, secondary `44px`, compact toolbars `36px`.
- Focus indicator: single `2px` mint ring at `2px` offset defined once on `.occ :focus-visible`.

---

## 5. Game Review & 16:9 Summary Report

- `review.css` (loaded after `navigation-pages.css`) styles the review workspace on the shared canvas: hairline tables with tabular figures, one card per report section, pill tabs, an expressive Coach bubble on a tile surface, and a display-face game title. Accuracy is set as type rather than a white chip, and the aside is a flat column separated by a single vertical hairline.
- **Shared Move Classification Map**: all move surfaces (summary table, move list, board badge, Coach badge, PGN viewer) read from one shared notation map rendered as a symbol inside a type-sized circle:
  `!!` brilliant, `!` great, `→` only move, `★` best, `✓` excellent, `✓` good, `B` book, `?!` inaccuracy, `?` mistake, `✗` miss, `??` blunder.
- **16:9 Summary Report**: final-position board with an eyebrow caption (plies, result) beside one report rail: real evaluation graph, player plates, accuracy, primary classification list as a single vertical column, game rating, and **Start Review** as the only full-width action. Phase rows appear only when viewport height can spare the space; on short 16:9 screens the rail summarizes the seven primary classifications, with Good, Book, and Inaccuracy joining at taller heights.

---

## 6. "Do NOT Touch / Never Do" Fix-Mode Guardrails

When fixing a bug or making a targeted UI edit, treat the following as hard constraints:

### Layout & Board Geometry
1. **NEVER clip, round, or distort the chessboard** — keep square corners and preserve board aspect ratio across all desktop and mobile viewports.
2. **NEVER let side-panel updates shift or resize the board** — keep Game Review and Analysis rails width-locked so engine lines, long Coach text, or tabs never cause layout jump.
3. **NEVER stack two navigation axes on one screen** — never show both desktop nav and `MobileBottomNav`, and never mount a top bar alongside a sidebar/rail/dock.
4. **NEVER leave the mobile bottom tab bar visible during active board sessions** (Review, Puzzles, Sparring, Analysis); always honor full-screen focus with a minimal Back exit.

### Surgical Fix Scope
5. **NEVER redesign neighboring screens** when asked to fix one component or bug.
6. **NEVER rename existing routes, state keys, CSS tokens, or shell IDs** unless explicitly requested.
7. **NEVER refactor unrelated CSS files or strip working Style Studio shells/themes** during a localized fix.
8. **NEVER touch protected paths** (`packages/chess-core/data/` or `C:\Base\chess-data`).

### Honest, Quiet & Accessible Controls
9. **NEVER add fake/placeholder buttons, dead links, debug/telemetry badges, or decorative drop shadows**.
10. **NEVER hardcode hex colors over `--occ-*` theme tokens** in new or edited UI components.
11. **NEVER convey move quality or errors by color alone** — always pair color with the classification glyph/icon and text or `aria-label`.
12. **NEVER add entrance/exit animations to `Ctrl+K` or arrow-key move stepping** — keyboard workflows must stay instant.

