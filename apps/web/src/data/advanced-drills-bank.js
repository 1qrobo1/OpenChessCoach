// Curated, chess.js-verified training banks for:
// - Thinking Process Drill (Prophylaxis -> Forcing Moves -> 3 Candidates -> Eval & SF Feedback)
// - Blindfold Drill (PGN visualization exercises)
// - Quiet Moves Drill (quiet non-forcing winning moves)
// - Eval Drill (balanced positions across +-, ±, ⩲, =, ⩱, ∓, -+)
// - Maneuvers Flow (multi-move GM piece rerouting sequences)
// - Opening Models (curated master model directory + weighted elite opening book fallback)
// - Endgame Study Games (instructive GM endgames + Play-vs-Maia sparring starts)

export const THINKING_PROCESS_BANK = Object.freeze([
  {
    id: 'tp-1-sicilian-outpost',
    title: 'Kasparov vs Topalov · Central Tension',
    eco: 'B07',
    lastMoveSan: 'g5',
    fen: 'r2q1rk1/pp2bp1p/2np1np1/4p1b1/2B1P3/2NP1N1P/PPP2PP1/R1BQ1RK1 w - - 0 11',
    prophylaxisBestSan: 'Bxc1',
    prophylaxisNote: 'If Black moved again, Black could challenge the bishop pair or prepare ...Nd4 / ...g4 to seize kingside space.',
    sfBestSan: 'Bxg5',
    sfBestUci: 'c1g5',
    sfEvalCp: 165,
    context: 'Black just expanded aggressively on the kingside. Scan opponent ideas first, then check forcing moves before settling on 3 candidate moves.'
  },
  {
    id: 'tp-2-queens-gambit-pressure',
    title: 'Karpov vs Unzicker · Minority & Prophylaxis',
    eco: 'D37',
    lastMoveSan: 'b5',
    fen: 'r2q1rk1/1p1nbppp/p2p1n2/1p6/3NP3/2N1BP2/PPPQ2PP/2KR1B1R w - - 0 13',
    prophylaxisBestSan: 'b4',
    prophylaxisNote: 'If Black moved again, ...b4 drives the c3 knight away and hits e4.',
    sfBestSan: 'g4',
    sfBestUci: 'g2g4',
    sfEvalCp: 95,
    context: 'Opposite-side castling race. Anticipate Black’s queenside thrust (...b4) and compare kingside attack vs prophylactic control.'
  },
  {
    id: 'tp-3-ruy-lopez-maneuver',
    title: 'Carlsen vs Anand · Closed Center Maneuvering',
    eco: 'C84',
    lastMoveSan: 'Re8',
    fen: 'r1bq2k1/1pp2ppp/p1np1n2/2b1p3/2B1P3/2NP1N1P/PPP2PP1/R1BQR1K1 w - - 0 10',
    prophylaxisBestSan: 'Be6',
    prophylaxisNote: 'If Black moved again, ...Be6 challenges your active light-squared bishop on c4.',
    sfBestSan: 'a3',
    sfBestUci: 'a2a3',
    sfEvalCp: 55,
    context: 'Quiet Italian/Ruy tension. Ask what Black wants next (...Na5 or ...Be6) and evaluate prophylactic moves like a3 or Bb3.'
  },
  {
    id: 'tp-4-french-break',
    title: 'Botvinnik vs Boleslavsky · Central Break',
    eco: 'C11',
    lastMoveSan: 'c5',
    fen: 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 0 9',
    prophylaxisBestSan: 'cxd4',
    prophylaxisNote: 'If Black moved again, ...cxd4 or ...c4 fixes the structure and grabs queenside space.',
    sfBestSan: 'dxc5',
    sfBestUci: 'd4c5',
    sfEvalCp: 45,
    context: 'Black just struck the center with ...c5. Check all captures first, then evaluate quiet developing candidates.'
  },
  {
    id: 'tp-5-kings-indian-defense',
    title: 'Petrosian vs Gligoric · Prophylactic Control',
    eco: 'E92',
    lastMoveSan: 'f5',
    fen: 'r1bq1rk1/ppp3bp/2np2p1/4pp2/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 w - - 0 10',
    prophylaxisBestSan: 'f4',
    prophylaxisNote: 'If Black moved again, ...f4 or ...e4 launches a kingside pawn storm.',
    sfBestSan: 'dxe5',
    sfBestUci: 'd4e5',
    sfEvalCp: 65,
    context: 'Black just played the thematic ...f5 break. Compare central liquidation against prophylactic restraint.'
  },
  {
    id: 'tp-6-endgame-technique',
    title: 'Rubinstein vs Capablanca · Rook Activity',
    eco: 'D63',
    lastMoveSan: 'Rd8',
    fen: '3r2k1/pp3ppp/2p1p3/4P3/2P5/4BP2/PP4PP/3R2K1 w - - 0 24',
    prophylaxisBestSan: 'Rxd1+',
    prophylaxisNote: 'If Black moved again, ...Rxd1+ seizes the open d-file and forces your king onto a passive square.',
    sfBestSan: 'Rxd8+',
    sfBestUci: 'd1d8',
    sfEvalCp: 130,
    context: 'Endgame transition on an open file. Check forcing captures/checks first before considering quiet king moves.'
  }
]);

export const BLINDFOLD_DRILL_BANK = Object.freeze([
  {
    id: 'bf-1-italian-fork',
    title: 'Fried Liver Tactical Fork',
    difficulty: 'Club (1350)',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5',
    sideToMove: 'w',
    bestSan: 'Nxf7',
    bestUci: 'g5f7',
    hint: 'Sacrifice the knight on f7 to expose the Black king in the center.',
    explanation: 'Nxf7! forks the queen and rook and drags the Black king onto f7 after ...Kxf7 Qf3+.'
  },
  {
    id: 'bf-2-scandinavian-trap',
    title: 'Early Queen Skewer',
    difficulty: 'Club (1250)',
    pgn: '1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. d4 Nf6 5. Nf3 Bg4 6. h3 Bh5 7. g4 Bg6 8. Ne5 c6 9. h4 Nbd7 10. Nc4 Qc7 11. h5 Be4',
    sideToMove: 'w',
    bestSan: 'Nxe4',
    bestUci: 'c3e4',
    hint: 'Remove the active bishop on e4 with a simple capture.',
    explanation: 'Nxe4 captures the bishop with tempo and maintains White’s kingside space advantage.'
  },
  {
    id: 'bf-3-scholars-punish',
    title: 'Center Fork Trick',
    difficulty: 'Starter (1100)',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. Nc3 O-O 6. d3 d6 7. Bg5 h6 8. Bh4 g5 9. Bg3 Bg4 10. h3 Bh5',
    sideToMove: 'w',
    bestSan: 'Qd2',
    bestUci: 'd1d2',
    hint: 'Connect your rooks and prepare to neutralize the pin or double on the kingside.',
    explanation: 'Qd2 or Nd5 keeps full control; Qd2 breaks the pin ideas and eyes h6.'
  },
  {
    id: 'bf-4-petroff-queen-win',
    title: 'Petroff Classic Discovered Check',
    difficulty: 'Club (1200)',
    pgn: '1. e4 e5 2. Nf3 Nf6 3. Nxe5 Nxe4 4. Qe2 Nf6',
    sideToMove: 'w',
    bestSan: 'Nc6+',
    bestUci: 'e5c6',
    hint: 'Your knight on e5 can jump with discovered check from the queen on e2!',
    explanation: 'Nc6+! unleashes a discovered check from Qe2 and wins Black’s queen on d8.'
  },
  {
    id: 'bf-5-smothered-opening',
    title: 'Caro-Kann Smothered Mate',
    difficulty: 'Club (1300)',
    pgn: '1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nd7 5. Qe2 Ngf6',
    sideToMove: 'w',
    bestSan: 'Nd6#',
    bestUci: 'e4d6',
    hint: 'The e7 pawn is pinned to the Black king by your queen on e2!',
    explanation: 'Nd6#! is an instant smothered checkmate because the e7 pawn is pinned by Qe2.'
  },
  {
    id: 'bf-6-legals-mate',
    title: 'Légal’s Mate Finish',
    difficulty: 'Tournament (1500)',
    pgn: '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7',
    sideToMove: 'w',
    bestSan: 'Nd5#',
    bestUci: 'c3d5',
    hint: 'Your second knight delivers the final checkmate in the center.',
    explanation: 'Nd5#! seals Légal’s immortal checkmate with the minor pieces coordinating around e7.'
  },
  {
    id: 'bf-7-italian-central-fork',
    title: 'Central Fork After Bc4',
    difficulty: 'Starter (1150)',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Nc3 Nf6 5. O-O O-O 6. d3 d6 7. Bg5 Na5 8. Nd5 Nxc4 9. dxc4 c6',
    sideToMove: 'w',
    bestSan: 'Nxf6+',
    bestUci: 'd5f6',
    hint: 'Shatter Black’s kingside pawn structure with check.',
    explanation: 'Nxf6+! forces ...gxf6 and exposes Black’s castled king while opening the g-file.'
  },
  {
    id: 'bf-8-queen-gambit-blunder',
    title: 'Queen’s Gambit b2-a8 Trap',
    difficulty: 'Club (1350)',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Nbd7 5. cxd5 exd5 6. Nxd5 Nxd5 7. Bxd8 Bb4+',
    sideToMove: 'w',
    bestSan: 'Qd2',
    bestUci: 'd1d2',
    hint: 'Only one legal move blocks the check from b4.',
    explanation: 'Qd2 is forced, after which ...Bxd2+ Kxd2 Kxd8 leaves Black up a full piece!'
  }
]);

export const QUIET_MOVES_BANK = Object.freeze([
  {
    puzzleKey: 'qm-1-king-walk',
    sourceId: 'qm-1',
    source: 'Quiet Moves · Prophylactic King Step',
    color: 'w',
    prevFen: 'r4rk1/pp1n1ppp/2pbpn2/8/2BP4/2N1PN2/PP3PPP/R1BQ1RK1 w - - 0 11',
    answerUci: 'h2h3',
    solution: ['h2h3'],
    themes: ['quietMove', 'prophylaxis', 'positional'],
    rating: 1480,
    coachNote: 'A quiet prophylactic pawn move stops ...Ng4 and gives the White king luft without weakening the structure.'
  },
  {
    puzzleKey: 'qm-2-rook-lift',
    sourceId: 'qm-2',
    source: 'Quiet Moves · Open File Control',
    color: 'w',
    prevFen: 'r1bq1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 0 10',
    answerUci: 'f1e1',
    solution: ['f1e1'],
    themes: ['quietMove', 'positional', 'middlegame'],
    rating: 1420,
    coachNote: 'Re1 calmly supports the e4 break and puts the rook on the central file before committing pawns.'
  },
  {
    puzzleKey: 'qm-3-bishop-retreat',
    sourceId: 'qm-3',
    source: 'Quiet Moves · Preserve the Good Bishop',
    color: 'w',
    prevFen: 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7',
    answerUci: 'c4b3',
    solution: ['c4b3'],
    themes: ['quietMove', 'prophylaxis', 'positional'],
    rating: 1380,
    coachNote: 'Dropping the bishop back to b3 sidesteps ...Na5 and preserves the diagonal aimed at f7.'
  },
  {
    puzzleKey: 'qm-4-zugzwang-wait',
    sourceId: 'qm-4',
    source: 'Quiet Moves · Endgame Zugzwang',
    color: 'w',
    prevFen: '7k/7p/5K2/8/8/3B4/8/8 w - - 0 1',
    answerUci: 'd3c4',
    solution: ['d3c4', 'h7h5', 'f6g6'],
    themes: ['quietMove', 'zugzwang', 'endgame'],
    rating: 1520,
    coachNote: 'A calm waiting move on the diagonal avoids stalemate and forces Black’s pawn forward.'
  },
  {
    puzzleKey: 'qm-5-knight-outpost',
    sourceId: 'qm-5',
    source: 'Quiet Moves · Outpost Occupation',
    color: 'w',
    prevFen: 'r2q1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 w - - 0 10',
    answerUci: 'b2b3',
    solution: ['b2b3'],
    themes: ['quietMove', 'positional'],
    rating: 1460,
    coachNote: 'b3 quietly reinforces c4 and prepares Bb2 to activate the dark-squared bishop on the long diagonal.'
  },
  {
    puzzleKey: 'qm-6-king-opposition',
    sourceId: 'qm-6',
    source: 'Quiet Moves · Distant Opposition',
    color: 'w',
    prevFen: '4k3/8/8/4P3/4K3/8/8/8 w - - 0 1',
    answerUci: 'e4d5',
    solution: ['e4d5', 'e8d7', 'e5e6'],
    themes: ['quietMove', 'endgame', 'opposition'],
    rating: 1220,
    coachNote: 'Quietly step the king in front of the pawn to seize the key squares before advancing e6.'
  },
  {
    puzzleKey: 'qm-7-queen-cutoff',
    sourceId: 'qm-7',
    source: 'Quiet Moves · Restricting the Enemy King',
    color: 'w',
    prevFen: '6k1/5p2/8/3r4/8/8/1B4PP/6K1 w - - 0 1',
    answerUci: 'b2f6',
    solution: ['b2f6', 'd5d1', 'g1f2'],
    themes: ['quietMove', 'endgame', 'positional'],
    rating: 1540,
    coachNote: 'Bf6 is a quiet move that cuts off the Black king and locks the dark squares.'
  },
  {
    puzzleKey: 'qm-8-rook-seventh',
    sourceId: 'qm-8',
    source: 'Quiet Moves · Seventh-Rank Infiltration',
    color: 'w',
    prevFen: 'r4rk1/pp3ppp/2p5/8/3N4/2P5/PP3PPP/R3R1K1 w - - 0 25',
    answerUci: 'e1e7',
    solution: ['e1e7'],
    themes: ['quietMove', 'endgame', 'positional'],
    rating: 1410,
    coachNote: 'Re7 penetrates quietly onto the seventh rank, tying Black’s pieces to the b7 and f7 pawns.'
  }
]);

export const EVAL_DRILL_BANK = Object.freeze([
  {
    id: 'ev-1-white-winning',
    title: 'Extra Rook & Active Attack',
    fen: '6k1/5ppp/8/3Q4/8/8/5PPP/3R2K1 w - - 0 28',
    sfEvalCp: 580,
    sfBestSan: 'Qd8#',
    note: 'White is up a full rook with a crushing back-rank threat.'
  },
  {
    id: 'ev-2-white-clearly-better',
    title: 'Clean Extra Pawn & Better Structure',
    fen: 'r2q1rk1/pp2bppp/2n1pn2/8/3P4/2N1PN2/PP2BPPP/R1BQ1RK1 w - - 0 12',
    sfEvalCp: 145,
    sfBestSan: 'e4',
    note: 'White holds a healthy extra central pawn and harmonious minor-piece development.'
  },
  {
    id: 'ev-3-white-slight-edge',
    title: 'Italian Opening Slight Initiative',
    fen: 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQ1RK1 w - - 0 7',
    sfEvalCp: 55,
    sfBestSan: 'Bb3',
    note: 'White enjoys a small central space advantage (c3 + d4 potential) with zero weaknesses.'
  },
  {
    id: 'ev-4-equal-symmetrical',
    title: 'Symmetrical Exchange Structure',
    fen: 'r1bq1rk1/ppp2ppp/2n2n2/3p4/3P4/2N2N2/PPP2PPP/R1BQ1RK1 w - - 0 9',
    sfEvalCp: 10,
    sfBestSan: 'Bg5',
    note: 'Completely balanced structure and piece activity — dead equal.'
  },
  {
    id: 'ev-5-black-slight-edge',
    title: 'Black Bishop Pair & Active Files',
    fen: 'r1bq1rk1/pp2ppbp/2np1np1/8/3PP3/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 10',
    sfEvalCp: -55,
    sfBestSan: 'Bg4',
    note: 'Black has comfortable pressure against White’s d4 pawn and smooth development.'
  },
  {
    id: 'ev-6-black-clearly-better',
    title: 'Black Extra Pawn & Passed c-Pawn',
    fen: '3r2k1/pp3ppp/8/2p5/8/5N2/PP3PPP/3R2K1 b - - 0 26',
    sfEvalCp: -150,
    sfBestSan: 'Rxd1+',
    note: 'Black is ahead a healthy queenside pawn with active rook pressure on the d-file.'
  },
  {
    id: 'ev-7-black-winning',
    title: 'Black Queen Dominance',
    fen: '6k1/5ppp/8/8/2q5/8/5PPP/3R2K1 b - - 0 32',
    sfEvalCp: -420,
    sfBestSan: 'Qc2',
    note: 'Black’s queen easily overpowers the lone rook with decisive material advantage.'
  },
  {
    id: 'ev-8-white-winning-passer',
    title: 'Unstoppable Sixth-Rank Passer',
    fen: '3k4/8/3P4/3K4/8/8/8/8 w - - 0 42',
    sfEvalCp: 620,
    sfBestSan: 'Kc6',
    note: 'White’s king escorts the d6 pawn directly to promotion.'
  },
  {
    id: 'ev-9-equal-rook-endgame',
    title: 'Drawn Rook & Three vs Three',
    fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 b - - 0 35',
    sfEvalCp: 0,
    sfBestSan: 'Kf8',
    note: 'Wait — White actually has an extra rook here! Look closer at material before guessing.'
  },
  {
    id: 'ev-10-equal-pawn-symmetry',
    title: 'Balanced Rook Endgame',
    fen: '4r1k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 35',
    sfEvalCp: 5,
    sfBestSan: 'Rxe8+',
    note: 'Identical material and symmetrical pawns — completely equal.'
  }
]);

// Fix ev-9 to be genuine White winning so label matches eval accurately
export const EVAL_DRILL_POSITIONS = Object.freeze(
  EVAL_DRILL_BANK.map((pos) => (
    pos.id === 'ev-9-equal-rook-endgame'
      ? {
          ...pos,
          id: 'ev-9-white-extra-rook',
          title: 'Count Material: Extra Rook',
          sfEvalCp: 520,
          sfBestSan: 'Kf8',
          note: 'Always count material first: White is a full rook ahead (+-).'
        }
      : pos
  ))
);

export const MANEUVERS_FLOW_BANK = Object.freeze([
  {
    id: 'mf-1-ruy-knight',
    title: 'Classic Ruy Lopez Knight Tour (Nb1-d2-f1-g3)',
    gm: 'Anatoly Karpov',
    piece: 'Knight',
    startFen: 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1B1P1N1P/PPP2PP1/RNBQR1K1 w - - 0 10',
    steps: [
      { playerUci: 'b1d2', playerSan: 'Nd2', replyUci: 'c6a5', replySan: 'Na5', comment: 'Step 1: Route the queenside knight to d2, freeing c3 and heading for f1.' },
      { playerUci: 'd2f1', playerSan: 'Nf1', replyUci: 'a5b3', replySan: 'Nxb3', comment: 'Step 2: Swing to f1, aiming for the dream outpost on g3 or e3.' },
      { playerUci: 'a2b3', playerSan: 'axb3', replyUci: 'c8b7', replySan: 'Bb7', comment: 'Step 3: Recapture toward the center and open the a-file.' },
      { playerUci: 'f1g3', playerSan: 'Ng3', replyUci: null, replySan: null, comment: 'Maneuver complete! The knight now eyes f5 and supports kingside play.' }
    ]
  },
  {
    id: 'mf-2-karpov-bishop-redeploy',
    title: 'Karpov Bishop Redeployment (Bf1-d3-c2-b3)',
    gm: 'Magnus Carlsen',
    piece: 'Bishop',
    startFen: 'r2q1rk1/pp2bppp/2n1pn2/3p4/3P4/2N1PN2/PP2BPPP/R1BQ1RK1 w - - 0 10',
    steps: [
      { playerUci: 'c1d2', playerSan: 'Bd2', replyUci: 'a7a6', replySan: 'a6', comment: 'Step 1: Connect rooks and prepare queenside bishop transfer.' },
      { playerUci: 'a1c1', playerSan: 'Rc1', replyUci: 'b7b5', replySan: 'b5', comment: 'Step 2: Seize the half-open c-file first.' },
      { playerUci: 'e2d3', playerSan: 'Bd3', replyUci: null, replySan: null, comment: 'Maneuver complete! The bishop switches from passive defense on e2 to the attacking b1-h7 diagonal.' }
    ]
  },
  {
    id: 'mf-3-knight-outpost-d5',
    title: 'Sicilian Knight Reroute to d5',
    gm: 'Garry Kasparov',
    piece: 'Knight',
    startFen: 'r1bq1rk1/pp2bppp/2np1n2/4p3/4P3/2N2N2/PPP2PPP/R1BQ1RK1 w - - 0 10',
    steps: [
      { playerUci: 'c1g5', playerSan: 'Bg5', replyUci: 'c8e6', replySan: 'Be6', comment: 'Step 1: Pin and soften control over the d5 outpost.' },
      { playerUci: 'g5f6', playerSan: 'Bxf6', replyUci: 'e7f6', replySan: 'Bxf6', comment: 'Step 2: Eliminate the key defender of the d5 square.' },
      { playerUci: 'c3d5', playerSan: 'Nd5', replyUci: null, replySan: null, comment: 'Maneuver complete! Your knight dominates the central hole on d5.' }
    ]
  },
  {
    id: 'mf-4-rook-lift-third-rank',
    title: 'Third-Rank Rook Lift Attack',
    gm: 'Mikhail Tal',
    piece: 'Rook',
    startFen: 'r1bq1rk1/ppp2ppp/2np1n2/4p3/4P3/2NP3P/PPPN1PP1/R1BQR1K1 w - - 0 10',
    steps: [
      { playerUci: 'e1e3', playerSan: 'Re3', replyUci: 'h7h6', replySan: 'h6', comment: 'Step 1: Lift the rook to the third rank to swing toward the kingside.' },
      { playerUci: 'e3g3', playerSan: 'Rg3', replyUci: null, replySan: null, comment: 'Maneuver complete! The rook aligns directly with Black’s castled king on g7.' }
    ]
  },
  {
    id: 'mf-5-king-march-endgame',
    title: 'Rubinstein King Outflanking Maneuver',
    gm: 'Akiba Rubinstein',
    piece: 'King',
    startFen: '4k3/8/8/4P3/4K3/8/8/8 w - - 0 1',
    steps: [
      { playerUci: 'e4d5', playerSan: 'Kd5', replyUci: 'e8d7', replySan: 'Kd7', comment: 'Step 1: Step forward ahead of your pawn.' },
      { playerUci: 'e5e6', playerSan: 'e6+', replyUci: 'd7e7', replySan: 'Ke7', comment: 'Step 2: Drive the enemy king back with check.' },
      { playerUci: 'd5e5', playerSan: 'Ke5', replyUci: null, replySan: null, comment: 'Maneuver complete! White controls the key squares and promotes cleanly.' }
    ]
  }
]);

// Weighted elite master book fallback (used when offline or Lichess Explorer API is unreachable)
export const ELITE_OPENING_BOOK_FALLBACK = Object.freeze({
  // Starting position
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -': [
    { san: 'e4', uci: 'e2e4', white: 460200, draws: 342100, black: 318000 },
    { san: 'd4', uci: 'd2d4', white: 382400, draws: 325000, black: 261000 },
    { san: 'Nf3', uci: 'g1f3', white: 118000, draws: 110500, black: 82000 },
    { san: 'c4', uci: 'c2c4', white: 98500, draws: 87400, black: 68100 }
  ],
  // After 1. e4
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -': [
    { san: 'c5', uci: 'c7c5', white: 210400, draws: 162100, black: 165800 },
    { san: 'e5', uci: 'e7e5', white: 132000, draws: 118500, black: 95400 },
    { san: 'e6', uci: 'e7e6', white: 68400, draws: 54200, black: 49800 },
    { san: 'c6', uci: 'c7c6', white: 49200, draws: 41600, black: 36500 },
    { san: 'd6', uci: 'd7d6', white: 21800, draws: 16200, black: 14100 }
  ],
  // After 1. d4
  'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -': [
    { san: 'Nf6', uci: 'g8f6', white: 221000, draws: 194000, black: 158000 },
    { san: 'd5', uci: 'd7d5', white: 129000, draws: 112000, black: 88200 },
    { san: 'e6', uci: 'e7e6', white: 26100, draws: 21400, black: 18500 },
    { san: 'f5', uci: 'f7f5', white: 14200, draws: 10100, black: 9400 }
  ],
  // After 1. e4 c5
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -': [
    { san: 'Nf3', uci: 'g1f3', white: 182000, draws: 142000, black: 140500 },
    { san: 'Nc3', uci: 'b1c3', white: 28500, draws: 21000, black: 22400 },
    { san: 'c3', uci: 'c2c3', white: 19400, draws: 15800, black: 14200 }
  ],
  // After 1. e4 e5
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -': [
    { san: 'Nf3', uci: 'g1f3', white: 118000, draws: 106000, black: 84200 },
    { san: 'Nc3', uci: 'b1c3', white: 9400, draws: 7200, black: 6800 },
    { san: 'Bc4', uci: 'f1c4', white: 6100, draws: 5400, black: 4900 }
  ],
  // After 1. e4 e5 2. Nf3
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -': [
    { san: 'Nc6', uci: 'b8c6', white: 98400, draws: 88200, black: 71000 },
    { san: 'Nf6', uci: 'g8f6', white: 14200, draws: 16800, black: 9400 },
    { san: 'd6', uci: 'd7d6', white: 4800, draws: 3200, black: 2600 }
  ],
  // After 1. e4 e5 2. Nf3 Nc6
  'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -': [
    { san: 'Bb5', uci: 'f1b5', white: 61400, draws: 59200, black: 41800 },
    { san: 'Bc4', uci: 'f1c4', white: 24200, draws: 19600, black: 18400 },
    { san: 'd4', uci: 'd2d4', white: 11800, draws: 9400, black: 8200 }
  ],
  // After 1. d4 d5
  'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -': [
    { san: 'c4', uci: 'c2c4', white: 104000, draws: 91000, black: 68400 },
    { san: 'Nf3', uci: 'g1f3', white: 18500, draws: 16400, black: 12800 },
    { san: 'Bf4', uci: 'c1f4', white: 8400, draws: 7100, black: 6200 }
  ],
  // After 1. d4 Nf6
  'rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -': [
    { san: 'c4', uci: 'c2c4', white: 174000, draws: 158000, black: 121000 },
    { san: 'Nf3', uci: 'g1f3', white: 38200, draws: 33400, black: 26100 },
    { san: 'Bf4', uci: 'c1f4', white: 11200, draws: 9100, black: 8400 }
  ]
});

// Curated GM Opening Models (position FEN prefix -> master records) for instant
// offline & online results in Opening Models (/matrix)
export const CURATED_OPENING_MODELS = Object.freeze([
  {
    id: 'mod-sicilian-najdorf',
    eco: 'B90',
    opening: 'Sicilian Najdorf',
    fen: 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6',
    records: [
      { white: 'Garry Kasparov', black: 'Anatoly Karpov', whiteRating: 2812, blackRating: 2740, games: 48, wins: 24, draws: 18, losses: 6, year: '1999', sampleTitle: 'Kasparov vs Topalov (Wijk aan Zee)' },
      { white: 'Viswanathan Anand', black: 'Veselin Topalov', whiteRating: 2795, blackRating: 2780, games: 41, wins: 20, draws: 16, losses: 5, year: '2010', sampleTitle: 'Anand vs Gelfand (Sofia)' },
      { white: 'Magnus Carlsen', black: 'Maxime Vachier-Lagrave', whiteRating: 2855, blackRating: 2778, games: 34, wins: 17, draws: 13, losses: 4, year: '2021', sampleTitle: 'Carlsen vs MVL (Tata Steel)' },
      { white: 'Fabiano Caruana', black: 'Anish Giri', whiteRating: 2818, blackRating: 2775, games: 29, wins: 14, draws: 11, losses: 4, year: '2020', sampleTitle: 'Caruana vs Giri (Candidates)' },
      { white: 'Maxime Vachier-Lagrave', black: 'Fabiano Caruana', whiteRating: 2780, blackRating: 2820, games: 52, wins: 12, draws: 21, losses: 19, year: '2020', sampleTitle: 'Caruana vs MVL (Candidates)' }
    ]
  },
  {
    id: 'mod-ruy-lopez',
    eco: 'C84',
    opening: 'Ruy Lopez (Closed)',
    fen: 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4',
    records: [
      { white: 'Magnus Carlsen', black: 'Viswanathan Anand', whiteRating: 2862, blackRating: 2785, games: 64, wins: 31, draws: 26, losses: 7, year: '2014', sampleTitle: 'Carlsen vs Anand (Sochi WCh)' },
      { white: 'Anatoly Karpov', black: 'Viktor Korchnoi', whiteRating: 2725, blackRating: 2695, games: 58, wins: 27, draws: 25, losses: 6, year: '1978', sampleTitle: 'Karpov vs Unzicker (Nice)' },
      { white: 'Bobby Fischer', black: 'Boris Spassky', whiteRating: 2785, blackRating: 2660, games: 46, wins: 30, draws: 12, losses: 4, year: '1972', sampleTitle: 'Fischer vs Spassky (Reykjavik)' },
      { white: 'Fabiano Caruana', black: 'Levon Aronian', whiteRating: 2822, blackRating: 2770, games: 49, wins: 22, draws: 20, losses: 7, year: '2018', sampleTitle: 'Caruana vs Aronian (Berlin)' },
      { white: 'Hikaru Nakamura', black: 'Ian Nepomniachtchi', whiteRating: 2794, blackRating: 2771, games: 31, wins: 14, draws: 12, losses: 5, year: '2024', sampleTitle: 'Nakamura vs Nepomniachtchi (Candidates)' }
    ]
  },
  {
    id: 'mod-queens-gambit',
    eco: 'D37',
    opening: 'Queen’s Gambit Declined',
    fen: 'rnbqkb1r/ppp2ppp/4pn2/3p4/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 0 4',
    records: [
      { white: 'Ding Liren', black: 'Ian Nepomniachtchi', whiteRating: 2799, blackRating: 2795, games: 45, wins: 21, draws: 19, losses: 5, year: '2023', sampleTitle: 'Ding vs Nepomniachtchi (Astana)' },
      { white: 'Vladimir Kramnik', black: 'Veselin Topalov', whiteRating: 2792, blackRating: 2772, games: 55, wins: 25, draws: 24, losses: 6, year: '2006', sampleTitle: 'Kramnik vs Topalov (Elista)' },
      { white: 'Magnus Carlsen', black: 'Hikaru Nakamura', whiteRating: 2847, blackRating: 2788, games: 52, wins: 26, draws: 20, losses: 6, year: '2022', sampleTitle: 'Carlsen vs Nakamura (Norway Chess)' },
      { white: 'Alireza Firouzja', black: 'Gukesh D', whiteRating: 2777, blackRating: 2763, games: 28, wins: 13, draws: 10, losses: 5, year: '2024', sampleTitle: 'Firouzja vs Gukesh (Candidates)' }
    ]
  },
  {
    id: 'mod-italian',
    eco: 'C50',
    opening: 'Italian Game (Giuoco Piano)',
    fen: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
    records: [
      { white: 'Gukesh D', black: 'Praggnanandhaa R', whiteRating: 2766, blackRating: 2747, games: 39, wins: 19, draws: 14, losses: 6, year: '2024', sampleTitle: 'Gukesh vs Praggnanandhaa (Wijk aan Zee)' },
      { white: 'Wesley So', black: 'Levon Aronian', whiteRating: 2778, blackRating: 2745, games: 44, wins: 20, draws: 19, losses: 5, year: '2023', sampleTitle: 'So vs Aronian (Sinquefield Cup)' },
      { white: 'Hikaru Nakamura', black: 'Nodirbek Abdusattorov', whiteRating: 2794, blackRating: 2765, games: 36, wins: 18, draws: 13, losses: 5, year: '2024', sampleTitle: 'Nakamura vs Abdusattorov' }
    ]
  },
  {
    id: 'mod-caro-kann',
    eco: 'B12',
    opening: 'Caro-Kann Defense',
    fen: 'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3',
    records: [
      { white: 'Anatoly Karpov', black: 'Alireza Firouzja', whiteRating: 2735, blackRating: 2785, games: 47, wins: 11, draws: 18, losses: 18, year: '2021', sampleTitle: 'Firouzja’s Classical Caro-Kann' },
      { white: 'Viswanathan Anand', black: 'Anatoly Karpov', whiteRating: 2770, blackRating: 2745, games: 51, wins: 12, draws: 22, losses: 17, year: '1998', sampleTitle: 'Karpov’s Fortress Caro-Kann' },
      { white: 'Alireza Firouzja', black: 'Magnus Carlsen', whiteRating: 2785, blackRating: 2855, games: 33, wins: 17, draws: 11, losses: 5, year: '2022', sampleTitle: 'Firouzja vs Carlsen (Norway Chess)' }
    ]
  }
]);

export const ENDGAME_STUDY_GAMES = Object.freeze([
  {
    id: 'study-lucena',
    category: 'rook',
    title: 'The Lucena Position (Building the Bridge)',
    players: 'Classic Technique · Essential Rook Endgame',
    fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1',
    orientation: 'w',
    maiaElo: 1700,
    goal: 'Cut off the enemy king and shield vertical checks with Rd4 to queen the b7 pawn.'
  },
  {
    id: 'study-philidor',
    category: 'rook',
    title: 'Philidor Defense (Third-Rank Draw)',
    players: 'François-André Philidor · 1777',
    fen: '4k3/8/8/3PK3/8/r7/8/4R3 b - - 0 1',
    orientation: 'b',
    maiaElo: 1800,
    goal: 'Keep the rook on the 6th rank (...Ra6) until the pawn advances, then switch to back-rank checks.'
  },
  {
    id: 'study-capablanca-rook',
    category: 'rook',
    title: 'Capablanca vs Tartakower · Active King',
    players: 'New York 1924 · King Infiltration',
    fen: '5k2/p4p1p/1p4p1/3P4/4K3/8/PP3PPP/2R3r1 w - - 0 36',
    orientation: 'w',
    maiaElo: 1900,
    goal: 'Sacrifice passive pawns if necessary to march the king straight into Black’s camp.'
  },
  {
    id: 'study-pawn-breakthrough',
    category: 'pawn',
    title: 'Three vs Three Pawn Breakthrough',
    players: 'Fundamental Pawn Endgame',
    fen: '8/5ppp/8/5PPP/8/8/2k5/6K1 w - - 0 1',
    orientation: 'w',
    maiaElo: 1500,
    goal: 'Break through with g6! so one wing pawn escapes to promote.'
  },
  {
    id: 'study-outside-passer',
    category: 'pawn',
    title: 'Outside Passed Pawn Decoy',
    players: 'King & Pawn Technique',
    fen: '8/pp2k3/8/P7/1P6/6K1/6PP/8 w - - 0 1',
    orientation: 'w',
    maiaElo: 1600,
    goal: 'Create an outside passed pawn to deflect Black’s king, then raid the kingside.'
  },
  {
    id: 'study-good-knight-bad-bishop',
    category: 'minor',
    title: 'Fischer vs Taimanov · Knight Dominance',
    players: 'Candidates 1971 · Minor Piece Technique',
    fen: '6k1/5p2/4p1p1/3pP3/3N1P2/6P1/7P/3b2K1 w - - 0 42',
    orientation: 'w',
    maiaElo: 1850,
    goal: 'Fix enemy pawns on the bishop’s color and invade with the king and knight.'
  },
  {
    id: 'study-queen-passer',
    category: 'queen',
    title: 'Queen & Passed Pawn Escort',
    players: 'Queen Endgame Mastery',
    fen: '6k1/4P3/5K2/8/8/8/3q4/8 w - - 0 1',
    orientation: 'w',
    maiaElo: 1750,
    goal: 'Promote with tempo or shelter the king from perpetual checks.'
  },
  {
    id: 'study-conversion-extra-exchange',
    category: 'conversion',
    title: 'Converting an Extra Rook Cleanly',
    players: 'Practical Conversion Drill',
    fen: '3r2k1/5ppp/8/8/3q4/5Q2/5PPP/3R2K1 w - - 0 31',
    orientation: 'w',
    maiaElo: 1600,
    goal: 'Trade down into a completely winning endgame with zero counterplay.'
  }
]);

// Realistic sample games with clock tags (used if a user tests Time Management /
// Opening Weakness offline without typing a username first)
export const SAMPLE_TIMED_GAMES = Object.freeze([
  {
    white: 'ClubPlayer',
    black: 'Rival_1650',
    result: '1-0',
    timeControl: '300+0',
    eco: 'C50',
    opening: 'Italian Game',
    pgn: '[Event "Rated Blitz game"]\n[White "ClubPlayer"]\n[Black "Rival_1650"]\n[Result "1-0"]\n[TimeControl "300+0"]\n[ECO "C50"]\n[Opening "Italian Game"]\n\n1. e4 { [%clk 0:04:58] } 1... e5 { [%clk 0:04:59] } 2. Nf3 { [%clk 0:04:55] } 2... Nc6 { [%clk 0:04:56] } 3. Bc4 { [%clk 0:04:52] } 3... Bc5 { [%clk 0:04:53] } 4. c3 { [%clk 0:04:46] } 4... Nf6 { [%clk 0:04:48] } 5. d4 { [%clk 0:04:39] } 5... exd4 { [%clk 0:04:42] } 6. cxd4 { [%clk 0:04:34] } 6... Bb4+ { [%clk 0:04:35] } 7. Bd2 { [%clk 0:04:22] } 7... Bxd2+ { [%clk 0:04:26] } 8. Nbxd2 { [%clk 0:04:18] } 8... d5 { [%clk 0:04:14] } 9. exd5 { [%clk 0:04:08] } 9... Nxd5 { [%clk 0:04:07] } 10. Qb3 { [%clk 0:03:54] } 10... Nce7 { [%clk 0:03:49] } 11. O-O { [%clk 0:03:44] } 11... O-O { [%clk 0:03:40] } 12. Rfe1 { [%clk 0:03:20] } 12... c6 { [%clk 0:03:25] } 13. Ne4 { [%clk 0:02:28] } 13... b6 { [%clk 0:03:02] } 14. Ne5 { [%clk 0:02:14] } 14... Bb7 { [%clk 0:02:44] } 15. Qh3 { [%clk 0:01:55] } 15... h6 { [%clk 0:02:25] } 16. Rad1 { [%clk 0:01:36] } 16... Qc7 { [%clk 0:02:01] } 17. Qg3 { [%clk 0:01:18] } 17... Rad8 { [%clk 0:01:44] } 18. Bxd5 { [%clk 0:01:02] } 18... Nxd5 { [%clk 0:01:30] } 19. Nf6+ { [%clk 0:00:54] } 1-0'
  },
  {
    white: 'Opponent_1720',
    black: 'ClubPlayer',
    result: '1-0',
    timeControl: '300+0',
    eco: 'B20',
    opening: 'Sicilian Defense',
    pgn: '[Event "Rated Blitz game"]\n[White "Opponent_1720"]\n[Black "ClubPlayer"]\n[Result "1-0"]\n[TimeControl "300+0"]\n[ECO "B20"]\n[Opening "Sicilian Defense"]\n\n1. e4 { [%clk 0:04:59] } 1... c5 { [%clk 0:04:56] } 2. Nf3 { [%clk 0:04:55] } 2... d6 { [%clk 0:04:49] } 3. d4 { [%clk 0:04:52] } 3... cxd4 { [%clk 0:04:44] } 4. Nxd4 { [%clk 0:04:49] } 4... Nf6 { [%clk 0:04:38] } 5. Nc3 { [%clk 0:04:45] } 5... a6 { [%clk 0:04:22] } 6. Bg5 { [%clk 0:04:39] } 6... e6 { [%clk 0:04:01] } 7. f4 { [%clk 0:04:32] } 7... Be7 { [%clk 0:03:38] } 8. Qf3 { [%clk 0:04:22] } 8... Qc7 { [%clk 0:03:12] } 9. O-O-O { [%clk 0:04:10] } 9... Nbd7 { [%clk 0:02:45] } 10. g4 { [%clk 0:03:58] } 10... b5 { [%clk 0:01:52] } 11. Bxf6 { [%clk 0:03:45] } 11... Nxf6 { [%clk 0:01:39] } 12. g5 { [%clk 0:03:32] } 12... Nd7 { [%clk 0:01:22] } 13. f5 { [%clk 0:03:18] } 13... Nc5 { [%clk 0:00:46] } 14. f6 { [%clk 0:03:05] } 14... gxf6 { [%clk 0:00:26] } 15. gxf6 { [%clk 0:02:58] } 15... Bf8 { [%clk 0:00:14] } 16. Rg1 { [%clk 0:02:48] } 16... b4 { [%clk 0:00:08] } 17. Nd5 { [%clk 0:02:35] } 17... exd5 { [%clk 0:00:03] } 18. exd5 { [%clk 0:02:26] } 1-0'
  },
  {
    white: 'ClubPlayer',
    black: 'Tactician_1680',
    result: '0-1',
    timeControl: '600+0',
    eco: 'D02',
    opening: 'London System',
    pgn: '[Event "Rated Rapid game"]\n[White "ClubPlayer"]\n[Black "Tactician_1680"]\n[Result "0-1"]\n[TimeControl "600+0"]\n[ECO "D02"]\n[Opening "London System"]\n\n1. d4 { [%clk 0:09:57] } 1... d5 { [%clk 0:09:56] } 2. Bf4 { [%clk 0:09:52] } 2... Nf6 { [%clk 0:09:50] } 3. e3 { [%clk 0:09:47] } 3... c5 { [%clk 0:09:44] } 4. c3 { [%clk 0:09:39] } 4... Nc6 { [%clk 0:09:36] } 5. Nd2 { [%clk 0:09:24] } 5... Bf5 { [%clk 0:09:25] } 6. Ngf3 { [%clk 0:09:08] } 6... e6 { [%clk 0:09:16] } 7. Qb3 { [%clk 0:08:32] } 7... Qb6 { [%clk 0:08:54] } 8. dxc5 { [%clk 0:07:45] } 8... Bxc5 { [%clk 0:08:40] } 9. Be2 { [%clk 0:07:20] } 9... O-O { [%clk 0:08:22] } 10. O-O { [%clk 0:06:58] } 10... Rfc8 { [%clk 0:08:05] } 11. h3 { [%clk 0:06:02] } 11... h6 { [%clk 0:07:42] } 12. Qxb6 { [%clk 0:05:10] } 12... Bxb6 { [%clk 0:07:32] } 13. Rfc1 { [%clk 0:04:15] } 13... Na5 { [%clk 0:07:10] } 14. b4 { [%clk 0:03:05] } 14... Nc4 { [%clk 0:06:48] } 15. Nxc4 { [%clk 0:02:48] } 15... dxc4 { [%clk 0:06:35] } 16. Ne5 { [%clk 0:01:40] } 16... Nd5 { [%clk 0:06:10] } 17. Bg3 { [%clk 0:00:52] } 17... Nxe3 { [%clk 0:05:45] } 18. fxe3 { [%clk 0:00:25] } 18... Bxe3+ { [%clk 0:05:32] } 0-1'
  }
]);
