# Scoresheet design

This document describes the scoresheet decoder in `packages/scoresheet-core`.
It uses only synthetic games and contains no personal data, photos or
third-party material.

## Model

A sheet is a list of cells, one per ply, in play order. Each cell holds:

- `readings`: candidate SAN strings, ranked best first. Each reading may carry
  a recognition confidence between 0 and 1.
- `selected`: the reading chosen by the decoder or a person.
- `confirmed`: true only when a person has chosen the reading.

Three things are kept apart on purpose:

1. **Recognition confidence** is what the reader reports. It is advisory.
2. **Legality** is decided by `chess.js`, the same library `chess-core` uses.
   A reading is legal only if the position allows it.
3. **Human confirmation** is an explicit choice recorded on the cell. A high
   confidence never confirms a cell by itself.

## Decoding

`decodeSheet` walks the cells in order and replays each reading on the current
position. It returns `complete` when every ply has exactly one legal reading,
`ambiguous` when more than one legal reading remains, and `illegal` when none is
legal. The decoder never throws on sheet content it can represent. Malformed
input raises a typed `ScoresheetError`.

## Notation normalization

People do not write SAN exactly. The decoder reduces both the reading and every
legal move to one comparison key before matching: annotations (`!?`) and check or
mate marks are dropped, `=` is dropped from promotions, castling zeros become
`O`, and case/spacing is ignored. A reading that starts with a capture and omits
the piece letter (`xe5`) matches every legal capture onto that square, so it
settles when one piece can take and stays ambiguous when two can. A confirmation
recorded against a variant (`0-0` for `O-O`) still counts as confirmed.

Normalization never invents a move. Long algebraic (`Ng1-f3`), descriptive
notation, and readings missing both the piece and the capture marker are still
rejected as unreadable.

## Confirmation

`nextQuestion` returns the first cell that cannot be settled, with its legal
options. `confirmCell` records a person's choice as a hard constraint: that cell
keeps one reading, marked confirmed, and the sheet is decoded again.
`confirmAll` repeats this until the sheet is complete. A cell that is already
settled by the rules is never asked about.

## Measured behaviour (synthetic, seeded)

Each game has 102 plies. Corruption replaces a cell's true move with a
misread, and the true move is kept as a second candidate.

| Corruption | Games | Corrupted cells | Ambiguous cells | Questions | Questions per game | Wrong results |
|---|---|---|---|---|---|---|
| 5% | 200 | 955 | 488 | 488 | 2.44 | 0 |
| 15% | 200 | 3028 | 1523 | 1523 | 7.62 | 0 |
| 30% | 200 | 6082 | 3020 | 3020 | 15.10 | 0 |

A 102-ply game with 30% corrupted cells took about 591 ms for `confirmAll` <!-- unverified: wall-clock timing recorded on this host; it varies with machine load, and a later re-run logged 491.5 ms -->
on this machine, and the heap change was within noise. These numbers were
measured and not tuned.

The **wrong results** column needs a caveat. The generator always keeps the
true move as one of the cell's candidates, so a corrupted cell is either
settled by the rules (the misread is illegal) or asked about (both are legal).
The column can therefore only be non-zero if confirmation or decoding
regresses; it is a regression check on the confirmation loop, not evidence of
reader quality. A sheet that really drops the true move is reported as
`illegal` rather than decoded into a different game, which is the property the
fuzz test pins down.

## Fuzzing

`test/s3-fuzz.test.js` runs 2,000 seeded cases with mixed corruption rates.
For each case the decoder must not throw, and any game it reports as complete
must replay legally from the start. A second test feeds garbage readings and
accepts only a typed `ScoresheetError`.

## What this decoder is not

Decoding is a legality filter over the candidate readings of each cell, applied in
order. It is not a global search: it cannot repair an earlier cell to make a later
one legal, and an ambiguity early in the game blocks everything after it. A
cost-based beam search over all candidate cells is the obvious next step and is not
implemented.

`confirmAll` throws `RangeError` when it reaches a cell with no legal reading
instead of skipping it. That is deliberate: a sheet with an unreadable cell has no
decodable continuation, and silently continuing would produce a different game
than the one on paper. Callers that need to record a partial sheet should decode
first and handle the `illegal` status.

## Compatibility

- The PGN codec (`toPgn` / `fromPgn`) writes the as-written text and the
  confirmed flag as comments. Movetext carries the decoded move, so a round
  trip restores the decoded game and keeps the reader's text beside it; the
  as-written text of a settled cell is not promoted to the move itself.
- Names can be anonymised as "White" and "Black".
- PGN input over 512 KB, variations and illegal moves return `INVALID_PGN`.
