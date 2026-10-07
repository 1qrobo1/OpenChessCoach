# Attributions

Only dependencies actually used by OpenChessCoach are listed here. No "adapted from" attribution comments exist in the source (verified by search); the items below were identified from the dependency manifests and bundled assets.

## Stockfish

The chess engine powering all analysis (https://stockfishchess.org/), licensed under GPL-3.0. **Not bundled** with this repository — users download and install the binary themselves (see README.md). The API communicates with it over the UCI protocol.

## cburnett chess pieces

Piece artwork rendered on the boards is the cburnett set by Colin M.L. Burnett, licensed under CC BY-SA 3.0 (see `apps/web/src/assets/cburnett-licence.txt`).

## Lichess accuracy formula

Game- and move-accuracy curves in `packages/chess-core` follow the formula published at https://lichess.org/page/accuracy. The implementation is written independently from the published mathematical description; no Lichess source code is copied.

## chess.js

Chess move generation, validation, and PGN parsing (https://github.com/jhlywa/chess.js), licensed under the BSD 2-Clause license.

## RatingNet

The experimental game-level rating estimator uses the RatingNet architecture (https://github.com/alankbi/ratingnet); its code is MIT licensed. **The trained weights are not distributed** with this project, and the **weights license is unverified** — confirm the terms before obtaining or sharing any weights yourself (see README.md).
