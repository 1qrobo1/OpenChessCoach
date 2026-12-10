import { readFileSync } from 'node:fs';
import { pgnKey } from '../src/state/library.js';
import { gameFromPgn } from '../src/state/game-library.js';
import core from '@openchesscoach/core';

const { replayPgn } = core;

const longGame = readFileSync(new URL('../fixtures/long-game.pgn', import.meta.url), 'utf8');

function rewrite(pgn, headers) {
  return String(pgn).replace(/^\[([A-Za-z0-9_]+)\s+"[^"]*"\]$/gm, (line, name) => (
    Object.prototype.hasOwnProperty.call(headers, name) ? `[${name} "${headers[name]}"]` : line
  ));
}

export const ACCOUNTS = [
  { id: 'chesscom:river_knight', provider: 'chesscom', username: 'river_knight', label: 'Main', tag: 'primary', includeInStats: true },
  { id: 'chesscom:quiet_pawn', provider: 'chesscom', username: 'quiet_pawn', label: 'Alt', tag: 'alt', includeInStats: false },
  { id: 'lichess:stone_bishop', provider: 'lichess', username: 'stone_bishop', label: 'stone_bishop', tag: '', includeInStats: true }
];

export const SETTINGS = {
  accounts: ACCOUNTS,
  primaryId: ACCOUNTS[0].id,
  timeControl: 'rapid',
  statsScope: 'all'
};

const sessionPgn = rewrite(longGame, {
  Event: 'Rated Rapid game',
  Site: 'Local fixture',
  Date: '2026.11.20',
  White: 'river_knight',
  Black: 'quiet_pawn',
  Result: '0-1',
  WhiteElo: '1221',
  BlackElo: '1224',
  TimeControl: '600+0',
  Opening: 'Sicilian Defence',
  Termination: 'Resigned'
})
  .replace(/\r?\n\r?\n1\. c3/, '\n[TimeControl "600+0"]\n[Opening "Sicilian Defence"]\n[Termination "Resigned"]\n\n1. c3')
  .replace(/\s+\*\s*$/, ' 0-1\n');

const winPgn = `[Event "Rated Rapid game"]
[Site "Local fixture"]
[Date "2026.11.19"]
[White "river_knight"]
[Black "steady_rook"]
[Result "1-0"]
[WhiteElo "1221"]
[BlackElo "1198"]
[TimeControl "600+0"]
[Opening "Italian Game"]
[Termination "Normal"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. a3 Nxe4 5. d4 exd4 6. Nxd4 Nc5 7. Be3 Be7 8. Qd2 Rb8 1-0`;

const lossPgn = `[Event "Rated Blitz game"]
[Site "Local fixture"]
[Date "2026.11.18"]
[White "quiet_pawn"]
[Black "river_knight"]
[Result "0-1"]
[WhiteElo "1188"]
[BlackElo "1217"]
[TimeControl "180+2"]
[Opening "French Defence"]
[Termination "Time forfeit"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1`;

const drawPgn = `[Event "Rated Rapid game"]
[Site "Local fixture"]
[Date "2026.11.17"]
[White "stone_bishop"]
[Black "calm_knight"]
[Result "1/2-1/2"]
[WhiteElo "1660"]
[BlackElo "1652"]
[TimeControl "600+5"]
[Opening "Russian Game"]
[Termination "Normal"]

1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 4. Nf3 Nxe4 5. d4 d5 6. Bd3 Nc6 7. O-O Be7 8. c4 Nb4 9. Be2 O-O 10. Nc3 Bf5 11. a3 Nxc3 12. bxc3 Nc6 13. Re1 Re8 1/2-1/2`;

const reviewPgn = `[Event "Rated Rapid game"]
[Site "Local fixture"]
[Date "2026.11.16"]
[White "stone_bishop"]
[Black "patient_queen"]
[Result "1-0"]
[WhiteElo "1660"]
[BlackElo "1604"]
[TimeControl "600+0"]
[Opening "Queen's Gambit"]
[Termination "Normal"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 8. cxd5 Nxd5 9. Bxe7 Qxe7 10. Nxd5 exd5 11. Rc1 Be6 12. Qa4 c5 1-0`;

export function seedGames() {
  return [
    gameFromPgn(sessionPgn, { provider: 'chesscom', externalId: '900001', account: ACCOUNTS[0], accountLabel: 'Main', accountTag: 'primary', importedAt: 1_700_000_000_000 }),
    gameFromPgn(winPgn, { provider: 'chesscom', externalId: '900002', account: ACCOUNTS[0], accountLabel: 'Main', accountTag: 'primary', importedAt: 1_700_000_000_001 }),
    gameFromPgn(lossPgn, { provider: 'chesscom', externalId: '900003', account: ACCOUNTS[1], accountLabel: 'Alt', accountTag: 'alt', importedAt: 1_700_000_000_002 }),
    gameFromPgn(drawPgn, { provider: 'lichess', externalId: 'AbCd1234', account: ACCOUNTS[2], accountLabel: 'Lichess', accountTag: '', importedAt: 1_700_000_000_003 }),
    gameFromPgn(reviewPgn, { provider: 'lichess', externalId: 'EfGh5678', account: ACCOUNTS[2], accountLabel: 'Lichess', accountTag: '', importedAt: 1_700_000_000_004 })
  ];
}

export function seedLibrary(games = seedGames()) {
  const reviewed = games.find((game) => game.externalId === 'EfGh5678');
  const parsed = gameFromPgn(reviewPgn, { provider: 'lichess', externalId: 'EfGh5678', account: ACCOUNTS[2], accountLabel: 'Lichess' });
  const records = [];
  // The review library entry only needs the fields the games list and the
  // opened workspace read. It is a completed saved review, not an import.
  records.push({ ply: 0, moveNumber: 1, color: 'w', san: 'd4', uci: 'd2d4', prevFen: 'start', fen: 'after' });
  return [{
    id: 7001,
    sourceKey: pgnKey(reviewPgn),
    title: 'stone_bishop vs patient_queen',
    importSource: 'lichess',
    username: 'stone_bishop',
    externalId: 'EfGh5678',
    accountId: ACCOUNTS[2].id,
    accountLabel: 'Lichess',
    review: {
      headers: parsed ? { White: 'stone_bishop', Black: 'patient_queen', Result: '1-0', Date: '2026.11.16', TimeControl: '600+0', WhiteElo: '1660', BlackElo: '1604', Opening: "Queen's Gambit" } : {},
      pgn: reviewPgn,
      records,
      summaries: { w: { accuracy: 81 }, b: { accuracy: 74 } }
    }
  }];
}

export function benchGames(count = 1000, pgn = winPgn) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(2026, 10, 20) - index * 60_000);
    return {
      key: `bench:${index}`,
      sourceKey: `bench-source:${index}`,
      provider: 'lichess',
      providerName: 'Lichess',
      externalId: `bench${index}`,
      url: '',
      accountId: ACCOUNTS[2].id,
      accountLabel: 'Lichess',
      accountTag: '',
      username: 'stone_bishop',
      white: 'stone_bishop',
      black: `player_${index}`,
      whiteRating: 1660,
      blackRating: 1500 + (index % 300),
      youRating: 1660,
      opponentRating: 1500 + (index % 300),
      opponent: `player_${index}`,
      userColor: 'w',
      result: '1-0',
      outcome: 'win',
      termination: 'Normal',
      playedAt: date.getTime(),
      dateLabel: 'Nov 20',
      timeControl: '600+0',
      timeControlLabel: 'Rapid 10+0',
      opening: index % 2 ? 'Italian Game' : 'Sicilian Defence',
      moveCount: 30,
      moveNumber: 15,
      finalFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      lastMove: null,
      pgn,
      importedAt: 1_700_000_000_000 + index
    };
  });
}

const newPastePgn = `[Event "Rated Rapid game"]
[Site "Local fixture"]
[Date "2026.11.14"]
[White "river_knight"]
[Black "fresh_rival"]
[Result "1-0"]
[WhiteElo "1221"]
[BlackElo "1230"]
[TimeControl "600+0"]
[Opening "Caro-Kann Defence"]
[Termination "Normal"]

1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5 5. Ng3 Bg6 6. h4 h6 7. Nf3 Nd7 8. h5 Bh7 9. Bd3 Bxd3 10. Qxd3 e6 11. Bf4 Ngf6 12. O-O-O Be7 13. Ne5 O-O 14. Kb1 c5 15. Nxd7 Qxd7 16. dxc5 Qxd3 17. Rxd3 Bxc5 18. Be5 1-0`;

export const IMPORT_GAME_PGN = newPastePgn;

export function reviewPayload(pgn = winPgn) {
  const parsed = replayPgn(pgn);
  return {
    ...parsed,
    pgn,
    records: parsed.records.map((record) => ({
      ...record,
      classification: { type: 'good', loss: 0.01, centipawnLoss: 5, accuracy: 92, beforeCp: 20, afterCp: 15 }
    })),
    summaries: {
      w: { accuracy: 81.2, gameRating: 1510 },
      b: { accuracy: 74.4, gameRating: 1470 }
    }
  };
}

export const PASTE_MULTI = `${winPgn}

[Event "Broken fixture"]
[Date "2026.11.15"]
[White "river_knight"]
[Black "quiet_pawn"]
[Result "*"]

1. e4 e5 2. Nf9

${newPastePgn}`;
