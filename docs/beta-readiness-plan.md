# Beta readiness plan

This document captures the current assessment and next steps for rating estimates and move classification. Keep the tracks independent: rating-estimate research should not block move-classification beta work.

## Track 1: Rating estimates — closed for now

### Research findings

- Phase-weighted CPL correlates with actual Lichess rating at r = -0.477 across 4,729 player-game observations. This implies a residual-error floor of about 400 Elo, far above the ±150 beta target. No transformation of this single feature can beat that floor. <!-- unverified: recorded harness run, commit not recorded -->
- In a player-grouped held-out comparison, mean CPL, phase-weighted CPL, and CPL accuracy all scored MAE ≈ 397–401 Elo. Direct isotonic calibration lowered MAE to 324, but its ±150 hit rate was worse at 24.9%, with much worse bias in the extreme rating bands. <!-- unverified: recorded harness run, commit not recorded -->
- Single-game FIDE performance rating (±800 table, opponent Elo plus result) scored MAE ≈ 786–791 on the four reference games. It is designed for multi-game averaging and is too noisy for a single game. <!-- unverified: recorded harness run, commit not recorded -->
- Chess.com's own game rating is anchored to the player's actual rating, so matching it is a circular target. Do not use it as ground truth.
- Corrected reference Chess.com estimates: KBNAIDU 350; fixture-player-one 450, 1250, 1900, and 1750; Sarkogian2 500; Kalrav_OP 1250; nityam19 1650.

### Beta decision

Label the rating estimate experimental or hide it behind a flag. Ship beta on move classification and accuracy; rating-estimate work does not block that beta.

### Future research direction

The promising future direction is a combined model using opponent-adjusted result plus move quality, with CPL variance and game length as additional features. Design and validate this model in a dedicated future effort rather than continuing single-feature tuning now.

## Accuracy metric update

A player-heldout check on 290 reviewed Chess.com games (196 held-out player-game scores) compared the existing score with Lichess and Chess-Review SF19 formulas. The Lichess-described volatility-weighted/harmonic method with its uncertainty bonus and book moves included had the lowest held-out MAE (7.71; bias −0.91; 47.4% within 5 points). No parameters were fit. The review summary and UI now use this single accuracy metric; legacy win-chance and CPL formulas remain unused for compatibility. <!-- unverified: recorded harness run, commit not recorded -->

## Track 2: Move classification — separate beta assessment

### Current assessment

Move classification is in substantially better shape and appears closer to the current beta bar, subject to its own validation. This is an assessment, not a claim that all classification cases are already validated.

### Proposed sequence

1. Assemble a representative review set covering ordinary moves, book moves, quiet inaccuracies, tactical mistakes and blunders, and edge cases.
2. Measure classification quality by category and inspect disagreements against human review as well as engine analysis.
3. Fix only issues demonstrated by that evaluation and add regression tests for each confirmed failure mode.
4. Define and meet a separate beta gate for classification, including acceptable error rates and known limitations.
5. Make the beta decision for classification independently of rating-estimate research.

### Next session starting point

Assemble the representative review set described above, then measure category-level agreement and inspect disagreements against human review and engine analysis. Keep rating-estimate work out of scope for that session.
