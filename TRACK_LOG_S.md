# TRACK_LOG_S — scoresheet lane (C:\occ-scoresheet, branch track/scoresheet)

## 2026-10-29 — Completion review of S1, S2, S3

Scope: verify the committed S1/S2/S3 work against `OGprompts.md`, re-run the
measurements, and resolve the handoff note that the S3 script "reported nine
incorrect results". One real S2 defect was found and fixed; the S3 number was
not reproducible. No production behaviour outside `packages/scoresheet-core`
was changed, and `PLAN_scoresheet.private.md` was read only (left untracked and
unmodified).

### 1. S3 measurement: the "nine incorrect results" does not reproduce

Both checked-in logs already said otherwise before this session started:

```
s3-measure.log          5%: wrong results 0; 15%: 0; 30%: 0
s3-measure.reverify.log 5%: wrong results 0; 15%: 0; 30%: 0
```

A fresh run (`s3-measure.rerun.log`, this session, machine otherwise idle)
reproduces all three lines exactly, wrong results 0, exit 0:

```
rate 5%:  games 200, corrupted 955,  ambiguous 488,  questions 488  (2.44/game),  wrong 0
rate 15%: games 200, corrupted 3028, ambiguous 1523, questions 1523 (7.62/game),  wrong 0
rate 30%: games 200, corrupted 6082, ambiguous 3020, questions 3020 (15.10/game), wrong 0
102-ply, 30% corrupted (36 cells): confirmAll 438.1 ms, heap delta -9.77 MB, questions 20
```

The commit `ed407a5` that introduced the script has no earlier revision of it,
so no committed state could have produced 3+3+3 = 9. The handoff figure is not
reproducible from this branch; nothing was changed to "make it pass".

**What the column actually means.** `synthetic-sheet.js` always keeps the true
move as one of the cell's readings. A corrupted cell therefore either has one
legal reading (the misread is illegal, settled by the rules) or two (both
legal, asked as a question). With the truth always a candidate and the
confirmation answered from the truth, `wrong results > 0` can only happen if
the confirmation loop or the decoder regresses. It is a regression check, not a
measure of decode quality. This caveat is now stated in
`docs/scoresheet-design.md` instead of leaving the zero to be read as evidence.

**Does it expose a decoder defect?** No. The properties that can fail are
covered elsewhere: the 2,000-case seeded fuzz pins "never throws, never returns
an illegal complete game", and a sheet whose true move is genuinely absent is
reported `illegal` rather than decoded into a different game. The separate
defect below was found by reviewing the codec, not by the measurement.

### 2. S2 defect found and fixed: the PGN round trip restored the misread

Reproduction (before the fix):

```
sheet cell 0 readings = ['Zz0' (illegible), 'e4' (true)]
decodeSheet -> complete, plies e4,e5
toPgn       -> "1. e4 {guess as-written:Zz0} e5 {guess as-written:e5} *"
fromPgn     -> ok: true
restored    -> readings [['Zz0'],['e5']], selected ['Zz0','e5']
decodeSheet(restored) -> illegal
```

`fromPgn` built each cell from the comment's as-written text instead of the
movetext move, so an illegible misread became the only reading and the restored
sheet no longer decoded. `asWritten` was also dropped by `createCell` because
the model had no field for it, so the comment text could not be kept beside the
move.

Fix (smallest change that keeps the S2 contract):

- `model.js`: optional `asWritten` on a cell (string, <= 24 chars, no braces),
  validated like the other fields; preserved through `createCell`/serialize.
- `pgn.js`: `toPgn` writes `cell.asWritten` when present; `fromPgn` restores
  the **movetext** move as the reading/selection and keeps the as-written text
  in `asWritten`. The comment regex now accepts spaces.
- `confirm.js`: a confirmation keeps the cell's original as-written text
  instead of dropping it.
- `test/s2-pgn.test.js`: two regression tests (illegible candidate round trip;
  confirmation + export keeps as-written and re-decodes complete).

### Commands and exact results

```
cd C:\occ-scoresheet\packages\scoresheet-core
  node --test                     tests 25  pass 25  fail 0  skipped 0  exit 0
  node scripts/s3-measure.js      exit 0 (numbers above)
```

S1 and S2 were re-read against the code: the model keeps recognition
confidence, legality and human confirmation separate; `decodeSheet` settles only
exactly-one-legal cells; `confirmCell` applies a hard constraint and re-decodes;
a custom FEN start is supported; PGN input over 512 KB, variations and illegal
moves return `INVALID_PGN` without throwing.

### Limitations / not done

- This lane is a legality filter over candidate readings, not the plan's
  cost-based beam search: it does not repair an earlier cell to make a later one
  legal, does not normalize sloppy notation (`xe5` for `exd5`, `0-0`), and does
  not rank alternatives by cost. The design doc describes what is implemented;
  the plan's beam search / two-sheet fusion / n-best output remain unbuilt and
  are not claimed.
- `confirmAll` throws `RangeError` when a cell has no legal reading; the decoder
  itself never throws on sheet content, but the confirmation helper does. A UI
  must handle that case (mark the game as ending here) before this is usable.
- The 102-ply timing is a single run on this VM under no other load.
