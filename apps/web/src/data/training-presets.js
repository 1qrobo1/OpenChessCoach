// Curated starter training content so Opening Trainer, Blunder Shield,
// Blunder Fix, and Woodpecker are immediately rich and playable even before
// external imports or personal reviewed blunders are loaded.
// Every FEN and move sequence is standard legal chess verified with chess.js.

export const CURATED_OPENING_COURSES = Object.freeze([
  {
    id: 'course-london-system',
    name: 'London System',
    variation: 'Classical Setup · 1. d4 d5 2. Bf4',
    preferredColor: 'w',
    tagline: 'Solid, repeatable dark-squared control with a clear kingside attacking plan.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      {
        move: 'd4',
        uci: 'd2d4',
        color: 'w',
        replyHint: '...d5',
        headline: 'Claim the center immediately',
        explanation: '1. d4 stakes out central space on d4 and e5 while opening the c1-h6 diagonal for your dark-squared bishop right away.'
      },
      {
        move: 'd5',
        uci: 'd7d5',
        color: 'b',
        headline: 'Black mirrors central control',
        explanation: 'Black stops e4 and fights for the e4/c4 squares directly.'
      },
      {
        move: 'Bf4',
        uci: 'c1f4',
        color: 'w',
        replyHint: '...Nf6',
        headline: 'The London bishop',
        explanation: 'Out before e3 closes the door. This bishop owns the b8-h2 diagonal for the rest of the game; it is the piece the whole system is built around.'
      },
      {
        move: 'Nf6',
        uci: 'g8f6',
        color: 'b',
        headline: 'Black develops the kingside knight',
        explanation: 'Nf6 controls e4 and prepares to castle kingside.'
      },
      {
        move: 'e3',
        uci: 'e2e3',
        color: 'w',
        replyHint: '...c5',
        headline: 'Lock in the pawn triangle',
        explanation: 'Now that the dark-squared bishop is safely outside the pawn chain, e3 reinforces d4 and opens the f1-a6 diagonal for your light-squared bishop.'
      },
      {
        move: 'c5',
        uci: 'c7c5',
        color: 'b',
        headline: 'Black challenges the d4 anchor',
        explanation: 'Black strikes at the center with c5—the main test of the London structure.'
      },
      {
        move: 'c3',
        uci: 'c2c3',
        color: 'w',
        replyHint: '...Nc6',
        headline: 'Build the unbreakable pyramid',
        explanation: 'c3 completes the classic London pawn pyramid (b2-c3-d4-e3). If Black trades on d4, you recapture with the e-pawn or c-pawn and keep rock-solid central control.'
      },
      {
        move: 'Nc6',
        uci: 'b8c6',
        color: 'b',
        headline: 'Black increases pressure on d4',
        explanation: 'Black develops naturally and prepares Qb6 or Bf5.'
      },
      {
        move: 'Nd2',
        uci: 'b1d2',
        color: 'w',
        replyHint: '...e6',
        headline: 'Support e4 and cover c4',
        explanation: 'Nd2 keeps the c3 pawn protected, avoids blocking the c-pawn, and prepares either Ngf3 or a timely e4 break.'
      }
    ]
  },
  {
    id: 'course-italian-game',
    name: 'Italian Game',
    variation: 'Giuoco Piano · 1. e4 e5 2. Nf3 Nc6 3. Bc4',
    preferredColor: 'w',
    tagline: 'Rapid piece development aimed directly at the vulnerable f7 square.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      {
        move: 'e4',
        uci: 'e2e4',
        color: 'w',
        replyHint: '...e5',
        headline: 'Open lines for queen and bishop',
        explanation: '1. e4 fights for d5 and f5 immediately and clears diagonals for two pieces on move one.'
      },
      {
        move: 'e5',
        uci: 'e7e5',
        color: 'b',
        headline: 'Black meets e4 symmetrically',
        explanation: 'Black claims an equal share of the center.'
      },
      {
        move: 'Nf3',
        uci: 'g1f3',
        color: 'w',
        replyHint: '...Nc6',
        headline: 'Develop with tempo on e5',
        explanation: 'Nf3 develops toward the center and immediately attacks Black’s undefended e5 pawn.'
      },
      {
        move: 'Nc6',
        uci: 'b8c6',
        color: 'b',
        headline: 'Natural defense of e5',
        explanation: 'Nc6 defends e5 while developing a piece toward the center.'
      },
      {
        move: 'Bc4',
        uci: 'f1c4',
        color: 'w',
        replyHint: '...Bc5',
        headline: 'Aim at the weakest square: f7',
        explanation: 'Bc4 takes aim straight at f7—the only square near Black’s king defended solely by the king—and clears the path for fast kingside castling.'
      },
      {
        move: 'Bc5',
        uci: 'f8c5',
        color: 'b',
        headline: 'Giuoco Piano symmetry',
        explanation: 'Black develops the bishop actively, mirroring pressure on f2.'
      },
      {
        move: 'c3',
        uci: 'c2c3',
        color: 'w',
        replyHint: '...Nf6',
        headline: 'Prepare the d4 central strike',
        explanation: 'Before castling or rushing attacks, c3 prepares d4 with tempo against the c5 bishop and gives your own c4 bishop a safe retreat on b3.'
      }
    ]
  },
  {
    id: 'course-caro-kann',
    name: 'Caro-Kann Defense',
    variation: 'Classical Structure · 1. e4 c6',
    preferredColor: 'b',
    tagline: 'Fight for d5 without trapping your light-squared bishop behind an e6 pawn.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      {
        move: 'e4',
        uci: 'e2e4',
        color: 'w',
        headline: 'White takes the center',
        explanation: 'White opens with the king pawn.'
      },
      {
        move: 'c6',
        uci: 'c7c6',
        color: 'b',
        replyHint: '2. d4',
        headline: 'Prepare d5 with pawn support',
        explanation: 'Unlike the French Defense (1...e6), 1...c6 supports ...d5 while leaving the c8-h3 diagonal completely open for your light-squared bishop.'
      },
      {
        move: 'd4',
        uci: 'd2d4',
        color: 'w',
        headline: 'White builds a full pawn center',
        explanation: 'White occupies both central squares.'
      },
      {
        move: 'd5',
        uci: 'd7d5',
        color: 'b',
        replyHint: '3. e5',
        headline: 'Challenge e4 immediately',
        explanation: 'd5 forces White to make a structural decision: advance, trade, or defend e4.'
      },
      {
        move: 'e5',
        uci: 'e4e5',
        color: 'w',
        headline: 'Advance Variation',
        explanation: 'White grabs space and fixes the pawn chain.'
      },
      {
        move: 'Bf5',
        uci: 'c8f5',
        color: 'b',
        replyHint: '4. Nf3',
        headline: 'Free the light-squared bishop',
        explanation: 'The entire point of 1...c6! You develop the bishop outside the pawn chain BEFORE playing ...e6, avoiding the cramped "bad bishop" problem.'
      }
    ]
  },
  {
    id: 'course-queens-gambit',
    name: "Queen's Gambit",
    variation: 'Classical Central Control · 1. d4 d5 2. c4',
    preferredColor: 'w',
    tagline: 'Deflect Black’s d5 pawn to dominate the center with e4 and rapid development.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      {
        move: 'd4',
        uci: 'd2d4',
        color: 'w',
        replyHint: '...d5',
        headline: 'Anchor the center',
        explanation: '1. d4 controls e5 and c5 with a pawn already protected by the queen.'
      },
      {
        move: 'd5',
        uci: 'd7d5',
        color: 'b',
        headline: 'Black stakes out d5',
        explanation: 'Black prevents e4 and contests central territory.'
      },
      {
        move: 'c4',
        uci: 'c2c4',
        color: 'w',
        replyHint: '...e6',
        headline: 'Undermine the d5 anchor',
        explanation: '2. c4 offers a flank pawn to trade off Black’s central d5 pawn. If Black accepts (...dxc4), White gets a huge center with e4 and easily wins the pawn back.'
      },
      {
        move: 'e6',
        uci: 'e7e6',
        color: 'b',
        headline: "Queen's Gambit Declined",
        explanation: 'Black holds d5 firmly at the cost of temporarily shutting in the c8 bishop.'
      },
      {
        move: 'Nc3',
        uci: 'b1c3',
        color: 'w',
        replyHint: '...Nf6',
        headline: 'Pressure d5 and prepare e4',
        explanation: 'Nc3 increases pressure on d5 while eyeing the e4 square.'
      },
      {
        move: 'Nf6',
        uci: 'g8f6',
        color: 'b',
        headline: 'Reinforcing d5',
        explanation: 'Black develops and keeps control of e4.'
      },
      {
        move: 'Bg5',
        uci: 'c1g5',
        color: 'w',
        replyHint: '...Be7',
        headline: 'Pin the defender of d5',
        explanation: 'Bg5 pins the f6 knight to the queen, indirectly weakening Black’s grip on the d5 square.'
      }
    ]
  },
  {
    id: 'course-ruy-lopez',
    name: 'Ruy Lopez',
    variation: 'Morphy Defense · 1. e4 e5 2. Nf3 Nc6 3. Bb5',
    preferredColor: 'w',
    tagline: 'Apply enduring pressure to the defender of e5 and build a strong classical center.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      { move: 'e4', uci: 'e2e4', color: 'w', replyHint: '...e5', headline: 'Stake out central space', explanation: 'Open diagonals for the light-squared bishop and queen immediately.' },
      { move: 'e5', uci: 'e7e5', color: 'b', headline: 'Black contests e4', explanation: 'Symmetrical central response.' },
      { move: 'Nf3', uci: 'g1f3', color: 'w', replyHint: '...Nc6', headline: 'Attack e5 with development', explanation: 'Develops toward the center and forces Black to defend e5.' },
      { move: 'Nc6', uci: 'b8c6', color: 'b', headline: 'Black defends e5', explanation: 'The most natural defense of the center pawn.' },
      { move: 'Bb5', uci: 'f1b5', color: 'w', replyHint: '...a6', headline: 'Pressure the defender of e5', explanation: 'Bb5 targets c6 and prepares fast castling with long-term central tension.' },
      { move: 'a6', uci: 'a7a6', color: 'b', headline: 'Morphy Defense', explanation: 'Black asks the bishop a question right away.' },
      { move: 'Ba4', uci: 'b5a4', color: 'w', replyHint: '...Nf6', headline: 'Keep the pin potential alive', explanation: 'Retreating to a4 preserves pressure along the diagonal toward e8.' },
      { move: 'Nf6', uci: 'g8f6', color: 'b', headline: 'Counterattacking e4', explanation: 'Black develops and puts pressure on e4.' },
      { move: 'O-O', uci: 'e1g1', color: 'w', replyHint: '...Be7', headline: 'Castle before defending e4', explanation: 'Castling brings the rook to e1 next, making e4 indirectly defended.' }
    ]
  },
  {
    id: 'course-sicilian-najdorf',
    name: 'Sicilian Najdorf',
    variation: 'Counterattack · 1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6',
    preferredColor: 'b',
    tagline: 'Create an unbalanced fight with queenside expansion and active minor-piece play.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      { move: 'e4', uci: 'e2e4', color: 'w', headline: 'White takes the center', explanation: 'King-pawn opening.' },
      { move: 'c5', uci: 'c7c5', color: 'b', replyHint: '2. Nf3', headline: 'Fight for d4 asymmetrically', explanation: 'Trading a wing pawn for a central d-pawn gives Black long-term central majority.' },
      { move: 'Nf3', uci: 'g1f3', color: 'w', headline: 'Preparing d4', explanation: 'White develops naturally to open the center.' },
      { move: 'd6', uci: 'd7d6', color: 'b', replyHint: '3. d4', headline: 'Control e5 first', explanation: 'd6 prevents e5 and prepares ...Nf6.' },
      { move: 'd4', uci: 'd2d4', color: 'w', headline: 'Open Sicilian', explanation: 'White opens central lines.' },
      { move: 'cxd4', uci: 'c5d4', color: 'b', replyHint: '4. Nxd4', headline: 'Trade flank pawn for center pawn', explanation: 'Opens the c-file for Black’s rook later.' },
      { move: 'Nxd4', uci: 'f3d4', color: 'w', headline: 'Centralized knight', explanation: 'White recaptures actively.' },
      { move: 'Nf6', uci: 'g8f6', color: 'b', replyHint: '5. Nc3', headline: 'Develop with tempo on e4', explanation: 'Forces White’s queenside knight to c3.' },
      { move: 'Nc3', uci: 'b1c3', color: 'w', headline: 'Defending e4', explanation: 'Natural development.' },
      { move: 'a6', uci: 'a7a6', color: 'b', replyHint: '6. Be3', headline: 'The Najdorf signature move', explanation: 'Takes away b5 from White’s pieces and prepares ...e5 or ...b5.' }
    ]
  },
  {
    id: 'course-french-defense',
    name: 'French Defense',
    variation: 'Advance Counterplay · 1. e4 e6 2. d4 d5 3. e5 c5',
    preferredColor: 'b',
    tagline: 'Strike directly at the base of White’s pawn chain with ...c5 and queenside pressure.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      { move: 'e4', uci: 'e2e4', color: 'w', headline: 'White opens e4', explanation: 'Claims central space.' },
      { move: 'e6', uci: 'e7e6', color: 'b', replyHint: '2. d4', headline: 'Prepare a rock-solid d5', explanation: 'e6 keeps f7 protected and supports ...d5.' },
      { move: 'd4', uci: 'd2d4', color: 'w', headline: 'Full pawn center', explanation: 'White occupies both central squares.' },
      { move: 'd5', uci: 'd7d5', color: 'b', replyHint: '3. e5', headline: 'Challenge e4 right away', explanation: 'Forces White to clarify the center.' },
      { move: 'e5', uci: 'e4e5', color: 'w', headline: 'Advance Variation', explanation: 'White grabs space and builds a d4-e5 chain.' },
      { move: 'c5', uci: 'c7c5', color: 'b', replyHint: '4. c3', headline: 'Attack the base on d4', explanation: 'The core French plan: immediately pressure d4 before White consolidates.' },
      { move: 'c3', uci: 'c2c3', color: 'w', headline: 'Reinforcing d4', explanation: 'White supports the chain.' },
      { move: 'Nc6', uci: 'b8c6', color: 'b', replyHint: '5. Nf3', headline: 'Add another attacker to d4', explanation: 'Develops with direct pressure on d4 and prepares ...Qb6.' }
    ]
  },
  {
    id: 'course-kings-indian',
    name: "King's Indian Defense",
    variation: 'Classical Break · 1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6',
    preferredColor: 'b',
    tagline: 'Invite a big White center, castle safely, and counterattack dynamically with ...e5.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      { move: 'd4', uci: 'd2d4', color: 'w', headline: 'Queen-pawn opening', explanation: 'White claims d4.' },
      { move: 'Nf6', uci: 'g8f6', color: 'b', replyHint: '2. c4', headline: 'Flexible piece control', explanation: 'Stops e4 for now and keeps pawn structure flexible.' },
      { move: 'c4', uci: 'c2c4', color: 'w', headline: 'Gaining queenside space', explanation: 'White expands on the c-file.' },
      { move: 'g6', uci: 'g7g6', color: 'b', replyHint: '3. Nc3', headline: 'Fianchetto the dark-squared bishop', explanation: 'Prepares ...Bg7 to fire down the a1-h8 diagonal.' },
      { move: 'Nc3', uci: 'b1c3', color: 'w', headline: 'Preparing e4', explanation: 'White readies a broad pawn center.' },
      { move: 'Bg7', uci: 'f8g7', color: 'b', replyHint: '4. e4', headline: 'The King’s Indian bishop', explanation: 'Clears the way for fast castling and targets d4.' },
      { move: 'e4', uci: 'e2e4', color: 'w', headline: 'Broad pawn center', explanation: 'White claims three central files.' },
      { move: 'd6', uci: 'd7d6', color: 'b', replyHint: '5. Nf3', headline: 'Stop e5 and prepare ...e5', explanation: 'Fixes e5 and opens the c8 bishop.' }
    ]
  },
  {
    id: 'course-vienna-gambit',
    name: 'Vienna Gambit',
    variation: 'Sharp 1. e4 e5 · 2. Nc3 Nf6 3. f4',
    preferredColor: 'w',
    tagline: 'Seize the center and open the f-file right away with an ambitious kingside thrust.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      { move: 'e4', uci: 'e2e4', color: 'w', replyHint: '...e5', headline: 'Claim the center', explanation: 'Opens lines for your bishop and queen.' },
      { move: 'e5', uci: 'e7e5', color: 'b', headline: 'Classical reply', explanation: 'Black mirrors in the center.' },
      { move: 'Nc3', uci: 'b1c3', color: 'w', replyHint: '...Nf6', headline: 'Guard e4 and keep f4 open', explanation: 'Unlike Nf3, Nc3 leaves the f-pawn free to advance.' },
      { move: 'Nf6', uci: 'g8f6', color: 'b', headline: 'Black develops kingside', explanation: 'Natural counterplay on e4.' },
      { move: 'f4', uci: 'f2f4', color: 'w', replyHint: '...d5', headline: 'Launch the Vienna Gambit', explanation: 'Challenges e5 immediately; taking ...exf4 lets White kick the knight with e5.' },
      { move: 'd5', uci: 'd7d5', color: 'b', headline: 'Black counterstrikes in the center', explanation: 'The principled response to a flank thrust.' },
      { move: 'fxe5', uci: 'f4e5', color: 'w', replyHint: '...Nxe4', headline: 'Open the f-file with tempo', explanation: 'Forces Black’s knight to move while opening your f-file for castling.' }
    ]
  },
  {
    id: 'course-scotch-game',
    name: 'Scotch Game',
    variation: 'Central Break · 1. e4 e5 2. Nf3 Nc6 3. d4',
    preferredColor: 'w',
    tagline: 'Break open the center on move three for fast, open piece activity.',
    lichessStudyName: 'Built-in Guided Course',
    lichessStudyOwner: 'OpenChessCoach',
    moves: [
      { move: 'e4', uci: 'e2e4', color: 'w', replyHint: '...e5', headline: 'Open the king pawn', explanation: 'Fights for central space right away.' },
      { move: 'e5', uci: 'e7e5', color: 'b', headline: 'Symmetrical center', explanation: 'Black claims e5.' },
      { move: 'Nf3', uci: 'g1f3', color: 'w', replyHint: '...Nc6', headline: 'Attack e5 immediately', explanation: 'Develops with tempo.' },
      { move: 'Nc6', uci: 'b8c6', color: 'b', headline: 'Defending e5', explanation: 'Natural knight development.' },
      { move: 'd4', uci: 'd2d4', color: 'w', replyHint: '...exd4', headline: 'Strike the center on move three', explanation: 'Forces Black to surrender the e5 stronghold.' },
      { move: 'exd4', uci: 'e5d4', color: 'b', headline: 'Black captures', explanation: 'Virtually forced to avoid losing a pawn.' },
      { move: 'Nxd4', uci: 'f3d4', color: 'w', replyHint: '...Bc5', headline: 'Dominate the center with active pieces', explanation: 'White enjoys open lines, easy development, and space.' }
    ]
  }
]);

