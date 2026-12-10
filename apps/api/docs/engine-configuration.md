# Engine configuration

How the Stockfish engine is configured, derived from
`apps/api/src/engine.js` (code only; no `.env` is read or required).

## Binary path

The engine binary is resolved in this order:

1. The `STOCKFISH_PATH` environment variable, when set.
2. Otherwise a default of `stockfish.exe` in the repository root
   (resolved from the API source directory as
   `path.join(__dirname, '..', '..', '..')`).

If neither exists, `engineStatus().available` is `false`, review requests
fail with an engine error, and `npm run bench:analysis` reports which
variable it looked for and exits non-zero.

## Related settings (all optional, from code)

| Variable | Default | Range | Meaning |
| --- | --- | --- | --- |
| `STOCKFISH_PATH` | `<repo>/stockfish.exe` | any path | Engine binary location. |
| `STOCKFISH_HASH_MB` | 256 | 256-512 (clamped) | Transposition-table size in MB. |
| `STOCKFISH_WORKERS` | min(CPUs, 4) | 1-10 (clamped) | Max concurrent engine subprocesses. |

Fixed by code (not configurable): `Threads = 1` per engine process and
`Clear Hash` before every search, so repeated analyses at the same depth
are reproducible.
