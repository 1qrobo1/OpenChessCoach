# UI Design Styles & System Blueprint for OpenChessCoach

> Saved reference blueprint for OpenChessCoach's dark-mode visual system ("The Modern Study Club" — Recipe A).

## Executive Summary

Across modern dark-mode design systems, product teardowns, and style libraries reviewed through late 2026, 20 actionable UI design styles align to varying degrees with OpenChessCoach's dark-mode, mint-accented identity and permanently oversized chessboard—alongside 8 expressive or novelty style families formally ruled out for dense chess analytics.

The highest-leverage architecture is **Recipe A ("The Modern Study Club")**:
- **Precision Dark SaaS (60%)** as the global structural skeleton (1px hairline borders, unified corner radii, clean unboxed nav links, crisp focus rings).
- **Calm Botanical Sage Obsidian (20%)** for low-fatigue dark surfaces (`#0A0D0B` → `#101412` → `#161B18` → `#1D2420`) and the dark-tuned **Botanical Study Board** (`#537049` / `#DCDFD3`).
- **Quantitative Telemetry + Dark Swiss (15%)** for strict 4-column tabular accuracy grids (`grid-template-columns: 1fr 48px 36px 48px`), clean Tufte win-chance splines, WHOOP-compressed KPI counters, and Steel-Ice/Mint Maia candidate bars.
- **Editorial Dark Minimalism (5%)** strictly for dashboard welcome headers and narrative coaching copy—never in numeric tables, clocks, or accuracy scores.

---

## 1. Visual Foundation & Four Screen Archetypes

1. **Daily Coaching Dashboard**: Editorial priority queue (*Today's work*), interactive tactical board (*Puzzle of the Day*), diagnostic progress meters (*Chess DNA*), compressed headline KPI counters (*Your Numbers*), and resume-game card (*Pick Up*).
2. **Board-Dominant Workspace**: ~70–75% desktop width for the 8×8 board with flush evaluation bar, docked player headers with tabular ratings, and cohesive playback toolbar.
3. **Dense Game-Review Analytics**: Win-probability curve, player accuracy percentages (tabular sans-serif), 11-tier move classification table (*Brilliant* through *Blunder*), estimated game ratings, and bottom actions in a ~25–30% right-hand rail.
4. **Human-vs-Engine (Maia) & Key Moments Feeds**: Unified segmented Elo selector (`1100`–`1900`), high-contrast divergence alert, dual-source probability bars (Steel-Ice `#8BB8D6` human vs. Mint `#7EE3B0` Engine `#1`), and win-chance swing rows (`ΔW %`).

---

## 2. Surface Elevation Tokens (Forest-Tinted Sage Obsidian vs. Pure Neutral)

| Elevation Tier | UI Functional Role | Sage Obsidian (Default) | OKLCH (L / C / H) | Pure Neutral Obsidian |
|---|---|---|---|---|
| **L0 Void / Canvas** | Page backdrop, recessed board stage | `#0A0D0B` | `0.155 / 0.0065 / 156.4°` | `#090A0B` |
| **L1 Base Shell** | Top nav bar, right analysis sidebar shell | `#101412` | `0.186 / 0.0074 / 164.1°` | `#111214` |
| **L2 Elevated Card** | Dashboard Bento cards, table rows, Maia panel | `#161B18` | `0.216 / 0.0095 / 159.2°` | `#17181B` |
| **L3 Interactive / Popover** | Hovered rows, inputs, dropdowns, active tabs | `#1D2420` | `0.252 / 0.0125 / 160.3°` | `#1F2125` |
| **Border Hairline** | Standard 1px card frames, table dividers | `#26302B` | `0.298 / 0.0164 / 163.6°` | `#272A2F` |
| **Border Strong / Active** | Focused inputs, active segmented tabs, buttons | `#36453D` | `0.375 / 0.0236 / 161.7°` | `#383C43` |

### Ink & Accent Tokens (WCAG 2.2 AA + APCA Verified)

- **Primary Ink**: `#E8EFEA` (`14.92:1` WCAG / `Lc -94.9` APCA on `#161B18`) — avoids harsh `#FFFFFF` halation.
- **Secondary Ink**: `#ACB9B1` (`8.58:1` / `Lc -61.5` on `#161B18`).
- **Tertiary / Metadata Ink**: `#8E9E95` (`6.21:1` / `Lc -46.5` on `#161B18`).
- **Primary Mint CTA**: `#7EE3B0` / `#8CE0B0` fill with near-black ink `#0A0D0B` (`12.32:1` / `Lc 77.6`); hover `#98EBC0` (`13.93:1` / `Lc 84.0`). Never place white text on light mint.

---

## 3. Dark-Tuned Chessboard Presets (AA Coordinate Contrast)

| Board Preset | Dark Square | Light Square | Coords on Dark Square | Coords on Light Square |
|---|---|---|---|---|
| **Botanical Study (Default)** | `#537049` | `#DCDFD3` | `#F2F4EC` (`5.00:1` / `Lc -75.1`) | `#3A5232` (`6.39:1` / `Lc 69.9`) |
| **Muted Obsidian Slate** | `#4E6358` | `#D5DDD8` | `#F2F5F3` (`5.89:1` / `Lc -80.1`) | `#2D3F36` (`8.08:1` / `Lc 74.7`) |
| **Classic Tournament** | `#769656` | `#EEEED2` | `#FFFFFF` (`3.35:1` / `Lc -66.3`) | `#4A6632` (`5.50:1` / `Lc 70.9`) |

---

## 4. Engineered 11-Tier Move Classification & Maia Palette (WCAG + APCA + CVD Verified)

| Move Tier / Role | Hex | Description | WCAG on `#161B18` | APCA Lc | Ink `#0A0D0B` on Badge |
|---|---|---|---|---|---|
| **Brilliant (`!!`)** | `#2EE6D6` | Electric Cyan | `11.13:1` | `-76.4` | `12.47:1` |
| **Great (`!`)** | `#70B5FA` | Bright Cobalt Sky | `8.04:1` | `-58.4` | `9.00:1` |
| **Only move (`→`)** | `#B3E84A` | Chartreuse Lime | `12.09:1` | `-81.1` | `13.54:1` |
| **Best (`★`)** | `#7EE3B0` | Brand Mint | `11.21:1` | `-76.5` | `12.56:1` |
| **Excellent (`✓`)** | `#5CC892` | Emerald Mid | `8.41:1` | `-60.8` | `9.42:1` |
| **Good (`✓`)** | `#8AB89F` | Muted Sage | `7.84:1` | `-57.0` | `8.78:1` |
| **Book (`B`)** | `#C9AA87` | Warm Parchment | `7.96:1` | `-57.8` | `8.91:1` |
| **Inaccuracy (`?!`)** | `#F4CA64` | Warm Ochre Gold | `11.19:1` | `-76.3` | `12.53:1` |
| **Mistake (`?`)** | `#F59B56` | Signal Amber | `8.06:1` | `-58.7` | `9.03:1` |
| **Miss (`×`)** | `#F285B5` | Luminous Orchid-Rose | `7.31:1` | `-54.0` | `8.18:1` |
| **Blunder (`??`)** | `#FF7570` | High-Luminance Coral-Red | `6.67:1` | `-50.2` | `7.47:1` |
| **Maia Alert Heading** | `#F88B8B` | On tinted dark alert well `#231416` | `7.66:1` | `-55.5` | — |
| **Maia Human Bar** | `#8BB8D6` | Steel-Ice (replaces clashing purple) | `8.24:1` | `-59.5` | — |
| **Engine `#1` Bar** | `#7EE3B0` | Brand Mint (`ΔE ≥ 0.124` CVD separation) | `11.21:1` | `-76.5` | `12.56:1` |

---

## 5. Component-Level Resolution Rules

1. **Global Navigation Bar**: Strip fills/borders off inactive tabs; apply subtle L3 `#1D2420` fill + `1px #36453D` border only on active tab; uniform icon stroke weight; crisp `4px`-radius `Ctrl K` keycap.
2. **Summary Accuracy Table & Win-Chance Graph**: Strict 4-column CSS Grid (`1fr 48px 36px 48px`) — left-aligned tier label, right-aligned White tabular count, centered `20px` circular badge glyph, right-aligned Black tabular count. Set accuracy values (`51.4%`, `49.4%`) in `22px` weight `600` sans `tabular-nums` (never serif). Slim win-probability chart to a smooth `1.5px` spline with `3px` key-moment dots.
3. **Maia Panel & Key Moments Feed**: Unified segmented Elo toggle (`32px` height, L1 track, solid Mint `#7EE3B0` active pill with `#0A0D0B` text); high-contrast alert card on `#231416` with `#F88B8B` heading and `#E8EFEA` body; `6px` Steel-Ice (`#8BB8D6`) human bar vs. Mint (`#7EE3B0`) Engine `#1` bar; Key Moments separating Miss (`#F285B5`) from Blunder (`#FF7570`) with `13px` tabular `ΔW %`.
4. **Corner-Radius & Spacing Discipline**: `8px` layout grid (`4px` micro-grid); four radius tiers: `4px` (keycaps/micro-badges), `8px` (inputs/toolbar buttons/segmented tabs), `12–16px` (cards/modals), `9999px` (primary pill CTAs only).
5. **Motion**: `cubic-bezier(0.16, 1, 0.3, 1)` at `120ms` for toggles/tabs and `200ms` for panels/drawers; compositor-only (`transform`, `opacity`).
6. **Tabular Numerals**: All accuracy percentages, Elo ratings, move counts, evals, and `ΔW %` deltas use `font-variant-numeric: tabular-nums`.

---

## 6. Style Catalog Summary

- **Tier 1 (Core Architectural)**: Editorial Dark Minimalism, Precision Dark SaaS, Calm Botanical / Biophilic Dark Minimalism, Quantitative Financial Terminal & Performance Telemetry UI, Dark Swiss / International Typographic Style, Modular Bento Grid UI.
- **Tier 2 (Modular Specialist Craft)**: Tactile Industrial Hardware (Braun/TE Graphite), Matte PBT Keycap / Unix Ricing, Quiet Luxury & Modern Heritage, Shibui / Japandi (`Ma`), macOS Dark Vibrancy, Interactive Scientific Notebook, TUI / Technical Blueprint, Dark Gallery Minimalism.
- **Tier 3 (Constrained / Companion)**: Dark OLED Consumer Media, Monochromatic/Duotone, Dark Glassmorphism (transient `Ctrl+K` modal only), Soft Neo-Brutalist, Cyberpunk OSL (brief `!!` Brilliant highlight only), Minimalist Flat / E-Ink Study (daylight polarity).
- **Tier 4 (Ruled Out)**: Claymorphism, Y2K/Chrome, Bauhaus, Art Deco/Vintage, 8-Bit Pixel/CRT, Frutiger Aero, Hand-Drawn, Surrealist/Vaporwave.
