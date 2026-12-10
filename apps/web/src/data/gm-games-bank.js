// Starter Grandmaster & Classical Model Games for Guess the GM Move (/telemetry).
// Includes public-domain 19th-century classics and original instructional model games,
// plus live online GM game hydration via /api/databases/gm-games.

import { Chess } from 'chess.js';

export const LIVE_GM_ROSTER = Object.freeze([
  { id: 'magnuscarlsen', name: 'Magnus Carlsen', title: 'GM', style: 'Universal endgame & squeeze' },
  { id: 'hikaru', name: 'Hikaru Nakamura', title: 'GM', style: 'Dynamic speed & tactical alertness' },
  { id: 'firouzja2003', name: 'Alireza Firouzja', title: 'GM', style: 'Sharp initiative & king attacks' },
  { id: 'fabianocaruana', name: 'Fabiano Caruana', title: 'GM', style: 'Deep calculation & opening prep' },
  { id: 'lachesisq', name: 'Ian Nepomniachtchi', title: 'GM', style: 'Fast intuition & counterattack' },
  { id: 'gukeshdommaraju', name: 'Gukesh D', title: 'GM', style: 'Concrete calculation & fighting chess' },
  { id: 'rpragchess', name: 'R Praggnanandhaa', title: 'GM', style: 'Creative imbalances & endgames' },
  { id: 'chesswarrior7197', name: 'Nodirbek Abdusattorov', title: 'GM', style: 'Practical pressure & resilience' },
  { id: 'gmwso', name: 'Wesley So', title: 'GM', style: 'Solid positional technique' },
  { id: 'danielnaroditsky', name: 'Daniel Naroditsky', title: 'GM', style: 'Instructive calculation & clarity' },
  { id: 'anishgiri', name: 'Anish Giri', title: 'GM', style: 'Deep theory & prophylaxis' },
  { id: 'polish_fighter3000', name: 'Jan-Krzysztof Duda', title: 'GM', style: 'Aggressive initiative' },
  { id: 'viditchess', name: 'Vidit Gujrathi', title: 'GM', style: 'Classical precision' },
  { id: 'ghandeevam2003', name: 'Arjun Erigaisi', title: 'GM', style: 'Relentless tactical pressure' },
  { id: 'vincentkeymer', name: 'Vincent Keymer', title: 'GM', style: 'Structured positional play' },
  { id: 'vladimirkramnik', name: 'Vladimir Kramnik', title: 'GM', style: 'Strategic mastery' }
]);

export const CURATED_GM_GAMES = Object.freeze([
  {
    id: 'classic-opera-1858',
    title: 'Paul Morphy vs Duke Karl & Count Isouard',
    event: 'Paris Opera Box',
    year: 1858,
    eco: 'C41',
    opening: 'Philidor Defense',
    white: 'Paul Morphy',
    black: 'Allies',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 6,
    difficulty: 'Club',
    theme: 'Rapid development & open-file attack',
    pgn: '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8#',
    notes: {
      11: 'Keep every piece entering with tempo rather than retreating.',
      18: 'Sacrifice a minor piece to tear open lines against an uncastled king.',
      22: 'Castle queenside with check-like pressure on the d-file.',
      24: 'Exploit the pin on d7 by piling up heavy pieces.',
      30: 'Deflect the final defender of the d8 square for a clean back-rank finish.'
    }
  },
  {
    id: 'classic-legal-trap',
    title: 'Sire de Legal vs Saint Brie',
    event: 'Paris Cafe',
    year: 1750,
    eco: 'C41',
    opening: 'Philidor Defense',
    white: 'Sire de Legal',
    black: 'Saint Brie',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 6,
    difficulty: 'Club',
    theme: 'Minor-piece mating net',
    pgn: '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5#',
    notes: {
      8: 'Look past the pin on the queen — check whether f7 and d5 create a forced mate.',
      10: 'Check on f7 first so the Black king must step onto e7.',
      12: 'Complete the three-piece checkmate in the center.'
    }
  },
  {
    id: 'classic-steinitz-bardeleben',
    title: 'Wilhelm Steinitz vs Curt von Bardeleben',
    event: 'Hastings',
    year: 1895,
    eco: 'C54',
    opening: 'Giuoco Piano',
    white: 'Wilhelm Steinitz',
    black: 'Curt von Bardeleben',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 14,
    difficulty: 'Master',
    theme: 'Central break & rook invasion',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Nc3 d5 8. exd5 Nxd5 9. O-O Be6 10. Bg5 Be7 11. Bxd5 Bxd5 12. Nxd5 Qxd5 13. Bxe7 Nxe7 14. Re1 f6 15. Qe2 Qd7 16. Rac1 c6 17. d5 cxd5 18. Nd4 Kf7 19. Ne6 Rhc8 20. Qg4 g6 21. Ng5+ Ke8 22. Rxe7+ Kf8 23. Rf7+ Kg8 24. Rg7+ Kh8 25. Rxh7+',
    notes: {
      26: 'Seize the open e-file immediately to stop Black from castling safely.',
      32: 'Open lines in the center with a pawn sacrifice while the enemy king stays on e8.',
      36: 'Plant the knight on the dominant e6 outpost.',
      42: 'Start the forcing rook-and-queen raid while keeping the back rank pinned.'
    }
  },
  {
    id: 'classic-retis-double-check',
    title: 'Richard Reti vs Savielly Tartakower',
    event: 'Vienna',
    year: 1910,
    eco: 'B15',
    opening: 'Caro-Kann Defense',
    white: 'Richard Reti',
    black: 'Savielly Tartakower',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 10,
    difficulty: 'Club',
    theme: 'Double check & queen deflection',
    pgn: '1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Qd3 e5 6. dxe5 Qa5+ 7. Bd2 Qxe5 8. O-O-O Nxe4 9. Qd8+ Kxd8 10. Bg5+ Kc7 11. Bd8#',
    notes: {
      14: 'Castle queenside to line up a rook directly opposite the uncastled king.',
      16: 'Sacrifice the queen to drag the king onto the open d-file for double check.',
      18: 'Deliver double check so the king is forced to move.'
    }
  },
  {
    id: 'classic-blackburne-attack',
    title: 'Joseph Blackburne vs Jacques Schwarz',
    event: 'Berlin',
    year: 1881,
    eco: 'C01',
    opening: 'French Exchange',
    white: 'Joseph Blackburne',
    black: 'Jacques Schwarz',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 16,
    difficulty: 'Advanced',
    theme: 'Kingside assault & bishop diagonal',
    pgn: '1. e4 e6 2. d4 d5 3. Nc3 Nf6 4. exd5 exd5 5. Nf3 Bd6 6. Bd3 c6 7. O-O O-O 8. Ne2 Bg4 9. Ng3 Qc7 10. Be3 Nbd7 11. Qd2 Rfe8 12. Rae1 Ne4 13. Qc1 Bxf3 14. gxf3 Nxg3 15. hxg3 Bxg3 16. Kg2 Bd6 17. Rh1 Nf8 18. Rh3 g6 19. Reh1 Rad8 20. Bg5 Rd7 21. c4 dxc4 22. Bxc4 h5 23. Rh4 b5 24. Bb3 Ne6 25. Bf6 Nf4+ 26. Qxf4 Bxf4 27. Rxh5 gxh5 28. Rxh5',
    notes: {
      32: 'Swing the rook onto the open h-file to target the weakened kingside.',
      48: 'Place the bishop on f6 to lock the enemy king in a mating net.',
      50: 'Sacrifice the queen to clear the h-file for the rook battery.'
    }
  },
  {
    id: 'classic-pillsbury-outpost',
    title: 'Harry Pillsbury vs Siegbert Tarrasch',
    event: 'Hastings',
    year: 1895,
    eco: 'D63',
    opening: "Queen's Gambit Declined",
    white: 'Harry Pillsbury',
    black: 'Siegbert Tarrasch',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 14,
    difficulty: 'Advanced',
    theme: 'e5 knight outpost & kingside storm',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. Nf3 Nbd7 6. Rc1 O-O 7. e3 b6 8. cxd5 exd5 9. Bd3 Bb7 10. O-O c5 11. Re1 c4 12. Bb1 a6 13. Ne5 b5 14. f4 Re8 15. Qf3 Nf8 16. Ne2 Ne4 17. Bxe7 Rxe7 18. Bxe4 dxe4 19. Qg3 f6 20. Ng4 Kh8 21. f5 Qd7 22. Rf1 Rd8 23. Rf4 Qd6 24. Qh4 Rde8 25. Nc3 Bd5 26. Nf2 Qc6 27. Rf1 b4 28. Ne2 Qa4 29. Ng4 Nd7 30. R4f2 Kg8 31. Nc1 c3 32. b3 Qc6 33. h3 a5 34. Nh2 a4 35. g4',
    notes: {
      24: 'Plant the knight on e5 — the signature outpost of this structure.',
      26: 'Reinforce the e5 knight with f4 and prepare a direct kingside attack.',
      40: 'Fix Black’s light squares with f5 before shifting heavy pieces to the kingside.'
    }
  },
  {
    id: 'classic-scholars-refutation-model',
    title: 'Italian Central Strike Model',
    event: 'Model Repertoire Game',
    year: 2024,
    eco: 'C54',
    opening: 'Italian Game · Mainline',
    white: 'Coach Model',
    black: 'Club Opponent',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 6,
    difficulty: 'Club',
    theme: 'd4 central break & f7 pressure',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Bd2 Bxd2+ 8. Nbxd2 d5 9. exd5 Nxd5 10. Qb3 Nce7 11. O-O O-O 12. Rfe1 c6 13. Ne4 b6 14. Ne5 Bb7 15. Rad1 Qc7 16. Qg3',
    notes: {
      8: 'Strike in the center while Black’s king is still uncastled.',
      18: 'Hit the d5 knight and b7 pawn simultaneously with the queen.',
      26: 'Centralize the knight to e5 with full piece coordination.'
    }
  },
  {
    id: 'classic-london-kingside-model',
    title: 'London System e5-Outpost Attack',
    event: 'Model Repertoire Game',
    year: 2024,
    eco: 'D02',
    opening: 'London System',
    white: 'Coach Model',
    black: 'Club Opponent',
    result: '1-0',
    playSide: 'w',
    startGuessPly: 6,
    difficulty: 'Club',
    theme: 'London pyramid & Ne5 kingside plan',
    pgn: '1. d4 d5 2. Bf4 Nf6 3. e3 e6 4. Nf3 Bd6 5. Bg3 O-O 6. Nbd2 c5 7. c3 Nc6 8. Bd3 b6 9. Ne5 Bb7 10. f4 Ne7 11. Qf3 Nf5 12. Bf2 Be7 13. g4 Nd6 14. Qh3 Nfe4 15. Nxe4 dxe4 16. Be2',
    notes: {
      8: 'Pull the bishop back to g3 so ...Bxg3 opens the h-file for your rook.',
      16: 'Occupy the e5 outpost once your pyramid is solid.',
      24: 'Launch the kingside pawns once the center is securely locked.'
    }
  }
]);

export function parseGmGameForGuessing(game) {
  if (!game?.pgn) return null;
  try {
    const chess = new Chess();
    chess.loadPgn(String(game.pgn));
    const history = chess.history({ verbose: true });
    if (history.length < 10) return null;
    const replay = new Chess();
    const plies = history.map((move, index) => {
      const fenBefore = replay.fen();
      const played = replay.move({
        from: move.from,
        to: move.to,
        ...(move.promotion ? { promotion: move.promotion } : {})
      });
      return {
        ply: index,
        moveNumber: Math.floor(index / 2) + 1,
        color: played.color,
        san: played.san,
        uci: `${played.from}${played.to}${played.promotion || ''}`,
        from: played.from,
        to: played.to,
        fenBefore,
        fenAfter: replay.fen(),
        note: game.notes?.[index] || ''
      };
    });
    const headers = chess.getHeaders();
    const playSide = game.playSide === 'b' ? 'b' : 'w';
    const minPly = Number.isInteger(game.startGuessPly) ? game.startGuessPly : Math.min(12, Math.floor(plies.length / 4));
    const guessPlies = plies.filter((entry) => entry.ply >= minPly && entry.color === playSide);
    if (!guessPlies.length) return null;
    return {
      id: game.id || `gm-${Date.now().toString(36)}`,
      title: game.title || `${headers.White || game.white || 'White'} vs ${headers.Black || game.black || 'Black'}`,
      event: game.event || headers.Event || 'Master Game',
      year: game.year || Number(String(headers.Date || '').slice(0, 4)) || null,
      eco: game.eco || headers.ECO || '',
      opening: game.opening || headers.Opening || 'Master Game',
      white: game.white || headers.White || 'White',
      black: game.black || headers.Black || 'Black',
      result: game.result || headers.Result || '*',
      playSide,
      difficulty: game.difficulty || 'Master',
      theme: game.theme || 'Master decision making',
      source: game.source || 'curated',
      plies,
      guessPlies
    };
  } catch (_error) {
    return null;
  }
}

export function scoreGmGuess({ playedUci, playedSan, expectedMove, usedHint = false }) {
  if (!expectedMove) return { matched: false, points: 0, label: 'No move' };
  const cleanActual = String(playedSan || '').replace(/[+#?!]+/g, '');
  const cleanExpected = String(expectedMove.san || '').replace(/[+#?!]+/g, '');
  const exact = playedUci === expectedMove.uci || (cleanActual && cleanActual === cleanExpected);
  if (exact) {
    return {
      matched: true,
      points: usedHint ? 70 : 100,
      label: usedHint ? 'GM Move (with hint)' : 'Exact GM Move!'
    };
  }
  // Same piece type or same destination square shows partial alignment with the GM plan
  const sameSquare = playedUci && expectedMove.uci && playedUci.slice(2, 4) === expectedMove.uci.slice(2, 4);
  const samePiece = playedUci && expectedMove.uci && playedUci.slice(0, 2) === expectedMove.uci.slice(0, 2);
  if (sameSquare || samePiece) {
    return {
      matched: false,
      points: 35,
      label: sameSquare ? 'Right target square — different piece' : 'Right piece — sharper square exists'
    };
  }
  return {
    matched: false,
    points: 0,
    label: 'Different idea — compare with GM move'
  };
}
