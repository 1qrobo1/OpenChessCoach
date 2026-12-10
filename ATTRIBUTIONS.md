# Attributions

OpenChessCoach uses the third-party projects and assets listed here. This file records attribution and provenance; it does not change any upstream license.

## Third-party projects

### Lichess (lila)

- **Project:** Lichess (lila)
- **Upstream:** https://github.com/lichess-org/lila
- **License:** AGPL-3.0
- **Version or commit used:** version not recorded
- **Use in OpenChessCoach:** The win-probability formula and Lichess-style move/game accuracy approach are reimplemented from Lichess's published accuracy description (https://lichess.org/page/accuracy). `WIN_COEFFICIENT = 0.00368208` appears at `apps/web/src/utils/chess.js:4`, `packages/chess-core/src/accuracy.js:17`, and `packages/chess-core/src/index.js:3`; `lichessGameAccuracy` is defined at `packages/chess-core/src/index.js:229`.
- **Code copied:** The repository states that the implementation was written independently from the published mathematical description and that no Lichess source code was used or copied. Exact provenance is unverified.

### Stockfish

- **Project:** Stockfish
- **Upstream:** https://github.com/official-stockfish/Stockfish
- **License:** GPL-3.0
- **Version or commit used:** version not recorded
- **Use in OpenChessCoach:** Stockfish runs as a separate external UCI process selected through `STOCKFISH_PATH` (`apps/api/src/engine.js:375`; setup in `README.md:21`). It is not linked into OpenChessCoach.
- **Code copied:** None; OpenChessCoach communicates with the external process over UCI.
- **Binary note:** No `stockfish.exe` or other Stockfish binary is tracked in git. If a Stockfish binary is redistributed with OpenChessCoach, GPL-3.0 requires offering the corresponding source for that binary.

### Chesskit

- **Project:** Chesskit
- **Upstream:** https://github.com/GuillaumeSD/Chesskit
- **License:** AGPL-3.0 as shipped in its `LICENCE` file. Its `package.json` declares `GPL-3.0-only`; the discrepancy is noted here.
- **Version or commit used:** `9622d502ab9fc84fc1486e22310a7df229a37e93`
- **Use in OpenChessCoach:** Read-only reference for product and analysis comparison, and source reference for the Great/Excellent classification rules. It is not a runtime dependency.
- **Code copied:** No source code copied. The rules are reimplemented from the published behavior over cached cp/PV data; see `packages/chess-core/src/profiles.js` for the upstream file/commit/licence header and the documented changes.

### WintrChess

- **Project:** WintrChess
- **Upstream:** https://github.com/WintrCat/wintrchess
- **License:** GPL-3.0, per its `LICENSE` file (SHA-256 `230184f60bae2feaf244f10a8bac053c8ff33a183bcc365b4d8b876d2b7f4809`).
- **Version or commit used:** `d145b20968955ca955cafe3fc3b51305f3bf41f9`
- **Use in OpenChessCoach:** Read-only reference for product and analysis comparison, and source reference for the Great/Excellent classification rules. It is not a runtime dependency.
- **Code copied:** No source code copied. The rules are reimplemented from the published behavior over cached cp/PV data; see `packages/chess-core/src/profiles.js` for the upstream file/commit/licence header and the documented changes.

## Other dependencies and assets

### cburnett chess pieces

Piece artwork rendered on the boards is the cburnett set by Colin M.L. Burnett, licensed under CC BY-SA 3.0 (see `apps/web/src/assets/cburnett-licence.txt`).

### chess.js

Chess move generation, validation, and PGN parsing (https://github.com/jhlywa/chess.js), licensed under the BSD 2-Clause license.

### RatingNet

The experimental game-level rating estimator uses the RatingNet architecture (https://github.com/alankbi/ratingnet); its code is MIT licensed. **The trained weights are not distributed** with this project, and the **weights license is unverified** — confirm the terms before obtaining or sharing any weights yourself (see README.md).

## Provenance rule

Any code adapted from a third-party project must carry a header comment naming the source repository, the upstream commit, the upstream file path, the upstream license, and what was changed. Do not copy code without that record.
