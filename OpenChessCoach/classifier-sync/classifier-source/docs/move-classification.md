# Move Classification Reference

This document describes how each move class is determined in `packages/chess-core/src/index.js`.

## Overview

Move classification uses mover-perspective centipawn loss (cpl) with specific thresholds and conditions.

**Units:** All thresholds are in centipawns from the mover's perspective.
- Positive cpl = loss for the mover
- `loss` = win-probability drop (mover's perspective), 0..1
- `winDrop = loss * 100` (percentage points)

**Perspective:** All evaluations are flipped to the mover's perspective:
- White mover: cpl = beforeCp - afterCp (White-oriented)
- Black mover: cpl = -beforeCp - (-afterCp) = afterCp - beforeCp (White-oriented flipped)

**Mate scores:** Handled via `normalizeScoreToWhite` in index.js and engine.js:
- Engine encoding: mate-in-N → ±(10000 - N*100), mated-in-N → -(10000 + N*100), mate 0 → -10000
- String path: ±(10000 - N*100), mate 0 → -10000 (after fix)

## Class Decision Tree (in order)

### 1. Book
- **Condition:** `ply < 10` AND `cpl <= 20` AND move matches known theory line
- **Theory source:** `BOOK_LINES` and `OPENING_BOOK` arrays
- **SAN normalization:** Strips `+ # ! ?` characters

### 2. Only Move
- **Condition:** `top` (played move == engine rank-1) AND
  - `cpl === 0`, or the narrow search-noise band below, AND
  - `(legalMoveCount === 1)` OR `(completeAlternativeSet AND all gaps >= 100)`
- **Search-noise band:** for an opening rook move (index 11–19, SAN starts `R`,
  no capture/check/mate) `cpl <= 30` is accepted when every alternative is at
  least 150cp worse. This is deliberately narrow; it keeps 7.Rb1 stable across
  depths 14 and 18 without relabelling ordinary adjacent top moves.
- **Complete alternative set:** `alternatives.length >= neededPvCount` (min(3, legalMoves)) AND `alternativeGaps.length >= neededPvCount - 1`

### 3. Miss
- **Condition:** NOT `top` AND `winBefore >= 0.95` AND `winAfter < 0.60` (win% bands, UNCALIBRATED) AND no measurable material loss
- **Semantics:** a decisive win was available via best play and the played move squandered it; replaces the ladder label. A squandered win that also loses material is a Blunder instead.

### 4. Brilliant
- **Condition:** all of `baseSound`, real sacrifice, context, soundness, and
  not-obvious gates below. It is evaluated before Great but after Only Move.
- **Sacrifice detection:** static capture exchange through the engine's best
  reply (see the design section below).

### 5. Great
- **Condition:** `top` AND `critical` AND `cpl <= 30` AND `completeAlternativeSet` AND `minGap >= 50` AND NOT `onlyMove`
- **Critical position:** `|beforeCp| >= 250` OR `|afterCp| >= 250` OR `captured` OR SAN contains `x + #`

### 6. Best
- **Condition:** `top` AND not Book/OnlyMove/Great

### 7. Excellent
- **Condition:** `cpl <= 10` (and not caught by above)

### 8. Good
- **Condition:** `cpl <= 30`

### 9. Inaccuracy
- **Condition:** `cpl <= 100`

### 10. Mistake
- **Condition:** `cpl <= 250`

### 11. Blunder
- **Condition:** either the move allows a new forced mate, or (`cpl > 250` OR
  `winningSwing`) AND a measured material loss of at least
  `blunderMaterialLossCp` (100)
- **Winning swing:** `beforePlayerCp >= 200` AND `afterPlayerCp <= 50`
- **Material requirement:** the mover must be at least 100cp worse off after the played
  move and the opponent's engine-best reply (net of trades and recaptures). A
  positional collapse that keeps the material balance is a Mistake, not a
  Blunder. When material cannot be measured (legacy records without usable
  FENs) the evaluation ladder stands, matching the pre-material-rule behaviour.
- **Mate exception:** a move that walks from a position that was not already
  lost to mate into one where the opponent has a forced mate is a Blunder even
  at level material. The mate must be new: a position that was already getting
  mated does not become a fresh Blunder by staying mated.

## Miss and Brilliant: design (own reasoning)

These definitions are our own reasoning; chess.com's exact rules are unpublished and no code was copied.

### Miss

A Miss is a squandered opportunity created by the opponent. The win% before
the move is the win% the engine guarantees under best play (the top line), so:

- **The opponent had just erred:** the immediately preceding record (the
  opponent's move) is classified `inaccuracy`, `mistake` or `blunder`. When the
  previous record has no classification (legacy data or a single-record caller)
  the label is unknown and the evaluation-only fallback below stands.
- **Had the win:** `winBefore >= missWinPercentBefore` (0.95, UNCALIBRATED) —
  the position was decisively won with best play.
- **A winning move existed:** implied by `winBefore` being the top line's value;
  the specific move is the engine's rank-1 choice.
- **Played something else:** NOT `top`.
- **The win actually slipped away:** `winAfter < missWinPercentAfter` (0.60,
  UNCALIBRATED) — the resulting position is no longer clearly winning.
- **Nothing was lost:** the move did not give up at least `blunderMaterialLossCp`
  (100) of material through the opponent's best reply. A squandered win that
  hangs a piece is a material Blunder, not a Miss.

Miss takes precedence over the ladder: a move that collapses a won position
shows as Miss rather than Blunder. Deliberately excluded: staying decisively
winning after the move (`winAfter >= missWinPercentAfter`) is NOT a Miss — the
ordinary ladder labels apply because the win was preserved, only slowed.

### Brilliant

A Brilliant requires **all** of the following, in this order:

1. **Reachable base label:** the move is `best`, `good`, or `great` after the
   ordinary ladder, and is not masked by book, only-move, or miss.
2. **Sound:** `baseSound` requires the engine's top move or `cpl <= 60`. The
   played move must be rank 1, or be in the MultiPV alternatives with a
   win-probability gap no larger than `maxWinProbabilityGap` (0.05). At least
   `minMultiPvLines` (2) usable alternatives are required. This is not a claim
   that any 60cp move is sound; the other gates still apply.
3. **Real sacrifice:** after playing the move and the engine's best reply from
   the after search, the mover must be at least `minimumSacrificeCp` (100) down
   in net material. The check follows the capture exchange on the move's target
   square with a minimax walk: the mover may decline a bad recapture, and the
   opponent may decline a bad capture. Both sides can pass. This is why
   defended pieces, ordinary trades, recaptures and plain attacks do not count.
4. **Context:** `winBefore <= 0.90` (not already decisively winning) and
   `winAfter >= 0.70` (the sacrifice must leave the mover clearly winning).
5. **Not obvious:** not a recapture on the previous move's target square, not a
   forced capture when there is only one legal move, not mate-in-one, and not a
   promotion.
6. **Scarce:** at most `maxPerGame` (2) Brilliants per game. Later candidates
   fall back to their pre-Brilliant label and carry a `brilliantLimit` reason.

Sacrifice detection deliberately does **not** see long-term or positional
compensation with no capture exchange on the target square. If the after search
has no reply (`bestMoveUci` absent, `(none)`, or illegal in the resulting
position), the move cannot be Brilliant (fail-safe false). A material-gaining
sequence never counts as a sacrifice because the net delta is positive.

The minimax exchange has two important consequences:

- A capture that is immediately recaptured is evaluated through the whole
  exchange, not just the first move. In 28.a7 the old code saw only `...Bxa7`
  and stopped at -100; the exchange is `...Bxa7 29.Rxa7+`, net +200 for White,
  so 28.a7 is not a sacrifice at all. The new context gate also blocks it: White
  was already at 97% win probability before the move.
- A recapture can look like a material loss if only the first capture is
  counted. `isRecapture` rejects a capture on the square the opponent just
  captured on, which removes the 69...cxb4 false positive.

### Threshold table (Brilliant values are provisional, not tuned against a labelled corpus)

| Constant | Value | Meaning |
| --- | --- | --- |
| `minimumSacrificeCp` | 100 | minimum net material loss through the reply and capture exchange |
| `maxWinProbabilityGap` | 0.05 | maximum win% gap to the engine's best line |
| `maxCentipawnLoss` | 60 | maximum cpl for a non-top move to remain Brilliant-eligible |
| `maxWinPercentBefore` | 0.90 | no Brilliant when the mover was already this likely to win |
| `minWinPercentAfter` | 0.70 | win% floor after the sacrifice |
| `maxPerGame` | 2 | per-game Brilliant cap |
| `minMultiPvLines` | 2 | usable MultiPV alternatives required |
| `maxCaptureSequencePlies` | 8 | capture-exchange walk bound |
| `onlyMoveCentipawnTolerance` | 30 | stability-only tolerance for the early-rook band |
| `brilliantRequiresTwoDepthConfirmation` | true | review pipeline must see Brilliant at both depths |
| `PIECE_VALUES` | p=100 n=300 b=300 r=500 q=900 | conventional material scale |

These live in `BRILLIANT_CONFIG` and `CLASSIFICATION_STABILITY`, also exposed as
`CLASSIFICATION_THRESHOLDS.brilliant` and `.stability`. They must not be tuned
without a calibration study.

### Great (unchanged, pre-existing)

Great remains the "difficult best move" class: top, critical position, small
cpl, a complete MultiPV alternative set, and a >= 50cp gap to the second
best move. It makes no sacrifice claim; a move satisfying both Brilliant and
Great shows as Brilliant (checked earlier in the chain).

### Chain order (updated)

`book` > `only-move` > `miss` > `brilliant` > `great` > `best` > `blunder` /
`mistake` / `inaccuracy` / `good` / `excellent`

### Recheck

`brilliant` joins the recheck list (`shouldRecheckMove`): the most
extraordinary label should survive a depth+4 verification pass, exactly
like `miss`, `mistake`, `blunder`, `great`, and `only-move`.

## Stability at depths 14 and 18

The private 100-game corpus was replayed from its engine cache at both
depths. Of 7,552 positions, 5,600 had complete before/after evaluations at
both depths. The overall label changes were **1,992 / 5,600 (35.6%)**; the
largest pair counts were:

| depth 14 | depth 18 | count |
| --- | --- | --- |
| mistake | mistake | 549 |
| best | best | 559 |
| blunder | blunder | 604 |
| inaccuracy | inaccuracy | 690 |
| great | only-move | 131 |
| good | inaccuracy | 111 |
| best | excellent | 102 |
| great | best | 98 |
| only-move | great | 134 |
| best | only-move | 78 |

The exact pair table has 58 distinct pairs. This is search-depth sensitivity
in the ordinary ladder, not a Brilliant-specific defect; the branch does not
claim the other classes are depth-stable. Two stability mechanisms were added:

- **Brilliant two-depth confirmation** (`brilliantRequiresTwoDepthConfirmation`):
  `review.js` reclassifies at depth+4 and drops Brilliant unless both searches
  agree. This is why the corpus shows 4 Brilliants at depth 14 but only 2 at
depth 18 (Nxc7+ and Rxb6); 17.c7 and 17.Rxf6 are depth-14-only.
- **Narrow early-rook only-move band** (`onlyMoveCentipawnTolerance`):
  7.Rb1's 4cp/0cp wobble would otherwise flip best/only-move between depths;
  the 30cp band applies only to quiet opening rook moves with every
alternative at least 150cp worse. It changes no other corpus label.

Old immediate-capture Brilliant counts at the same positions were 56 at depth
14 and 44 at depth 18; the new counts are 4 and 2. The four current depth-14
Brilliants are Nxc7+ (game 11), Rxb6 (game 18), Rxf6 (game 64), and c7
(game 17). All four are real capture-exchange or pawn sacrifices under the
new check; the latter two are downgraded at depth 18, so they do not survive
two-depth confirmation in `review.js`. A depth-14 scan of all eight
classification PGN fixtures, the Opera Game and the reference Lichess game
found no current Brilliant in any of them; 28.a7 in the 184269272974 fixture is
best, not Brilliant.

## Recheck Logic (`shouldRecheckMove`)

A move is rechecked at `depth + 4` if:
- Type is `miss`, `mistake`, `blunder`, `great`, `only-move`, or `brilliant`
- `loss >= 0.05`
- `cpl >= 150`
- Loss near boundary (0.01, 0.05, 0.09, 0.30) within ±0.015

The recheck uses `depth + 4` with MultiPV 3 for the "before" search and single-PV for "after".

## Mate Handling

**Engine path (rawCp from Stockfish):**
- `mate N (N>0)`: side-to-move mates in N → +(10000 - N*100)
- `mate -N`: side-to-move mated in N → -(10000 + N*100)
- `mate 0`: side-to-move is checkmated → -10000

**String path (score strings like "#M3", "mate 3"):**
- Uses symmetric encoding: ±(10000 - N*100)
- Mate 0 → -10000 (after fix)

**Inconsistency:** Engine uses asymmetric negative encoding (-10000 - N*100), string path uses symmetric (-(10000 - N*100)). Both saturate win% sigmoid and cpl clamp; difference only matters in deep-mate ranges.

## Relevant Constants (CLASSIFICATION_THRESHOLDS)

```javascript
{
  bookMaxPly: 10,
  bookMaxCentipawnLoss: 20,
  excellentCentipawnLoss: 10,
  goodCentipawnLoss: 30,
  inaccuracyCentipawnLoss: 100,
  mistakeCentipawnLoss: 250,
  blunderWinningPositionCp: 200,
  blunderAfterMoveCp: 50,
  blunderMaterialLossCp: 100,
  onlyMoveAlternativeGapCp: 100,
  greatAlternativeGapCp: 50,
  criticalPositionCp: 250,
  missWinPercentBefore: 0.95,      // UNCALIBRATED
  missWinPercentAfter: 0.60,        // UNCALIBRATED
  brilliant: BRILLIANT_CONFIG,      // nested Brilliant rules
  stability: CLASSIFICATION_STABILITY
}
```

## Key Functions

- `classifyMove(record, index, records, before, after)` - main classification
- `normalizeScoreToWhite(evaluation, fen)` - converts engine/string scores to White-oriented cp
- `expectedScore(whiteCp, color)` - win probability from White-oriented cp
- `materialLostThroughBestReply(record, after)` - net material the mover gave up through the opponent's best reply (null when unmeasurable)
- `shouldRecheckMove(classification)` - determines if recheck needed
- `isBookMove(records, index, cpl)` - book move detection

## Design decision: chain order and sacrifice moves (A7)

The chain order — `book > only-move > miss > brilliant > great > best >
ladder` — is itself a design decision: when several classes could apply, the
earliest check wins. One consequence is deliberate and worth stating plainly:

**A winning sacrifice that is also an effectively forced move classifies as
only-move, not brilliant.** The Opera Game provides two measured examples
(depth 14, verification depth 18, live Stockfish):

- **16.Qb8+!** is the engine's top move with zero loss and every MultiPV-3
  alternative at least 100cp worse, so the only-move check fires immediately;
  brilliant is never reached. chess.com famously marks this move Brilliant.
- **13.Rxd7!** is a rook-for-knight sacrifice that stays winning, but every
  MultiPV-3 alternative is at least 100cp worse at both depths, so the
  only-move check absorbs it directly.

We keep this order because only-move describes the decision the player
actually faced (nothing else was competitive), while brilliant asserts a
sacrifice the engine must verify; when both are true the classifier reports
the forcing character of the move. A line had to be drawn, and this is where
it is drawn. This is why the three real sacrifices in the private corpus that
are only-move (Opera 13.Rxd7, Opera 16.Qb8+, and game 64's 17.Rxf6 at depth 18)
remain only-move; the first two are stable, the third is Brilliant at depth 14
and only-move at depth 18.

### 7.Rb1 and WintrChess

WintrChess labels 7.Rb1 in `r1b1k1nr/pppp1ppp/2n5/4P3/1b6/2N2N2/PqPBPPPP/1R1QKB1R b Kkq - 3 7`
Brilliant because its PGN carries the `$3` annotation; `$3` is a PGN
annotation, not an engine verdict, and WintrChess's classifier consumes it.
OCC does not read `$3` as a Brilliant fact and does not label the move
Brilliant. Live Stockfish at depth 14 gives +206 before and +202 after (4cp
loss, 68.1%/67.8% win), with alternatives -14 and -102; at depth 18 it gives
+226 before and +230 after (0cp loss, 69.7%/70.0% win), with alternatives 69
and -103. The narrow early-rook stability band makes both depths only-move; it
is never Brilliant at either depth or profile. The WintrChess detector and
OCC's detector are separate systems and are not expected to agree on this
annotation-driven label.
