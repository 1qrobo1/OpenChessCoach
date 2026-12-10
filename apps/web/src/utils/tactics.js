import { Chess } from 'chess.js';

const FILES = 'abcdefgh';
export const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 });
export const PIECE_LABELS = Object.freeze({
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king'
});

const KNIGHT_DELTAS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1]
];
const KING_DELTAS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1],
  [0, 1], [1, -1], [1, 0], [1, 1]
];
const BISHOP_RAYS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_RAYS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const QUEEN_RAYS = [...BISHOP_RAYS, ...ROOK_RAYS];

const ALL_SQUARES = (() => {
  const out = [];
  for (let r = 0; r < 8; r += 1) {
    for (let f = 0; f < 8; f += 1) out.push(`${FILES[f]}${r + 1}`);
  }
  return out;
})();

// Canonical Lichess-style tactical motif taxonomy used across coach feedback
// badges, motif summaries, and annotated PGN exports.
export const LICHESS_TACTIC_THEMES = Object.freeze({
  fork: { id: 'fork', label: 'Fork', category: 'tactic' },
  pin: { id: 'pin', label: 'Pin', category: 'tactic' },
  skewer: { id: 'skewer', label: 'Skewer', category: 'tactic' },
  discoveredAttack: { id: 'discoveredAttack', label: 'Discovered attack', category: 'tactic' },
  doubleCheck: { id: 'doubleCheck', label: 'Double check', category: 'tactic' },
  smotheredMate: { id: 'smotheredMate', label: 'Smothered mate', category: 'mate' },
  backRankMate: { id: 'backRankMate', label: 'Back-rank mate', category: 'mate' },
  arabianMate: { id: 'arabianMate', label: 'Arabian mate', category: 'mate' },
  hookMate: { id: 'hookMate', label: 'Hook mate', category: 'mate' },
  queenSupportMate: { id: 'queenSupportMate', label: 'Queen support mate', category: 'mate' },
  capturingDefender: { id: 'capturingDefender', label: 'Removing the defender', category: 'tactic' },
  deflection: { id: 'deflection', label: 'Deflection', category: 'tactic' },
  attraction: { id: 'attraction', label: 'Attraction / Decoy', category: 'tactic' },
  overloading: { id: 'overloading', label: 'Overloading', category: 'tactic' },
  interference: { id: 'interference', label: 'Interference', category: 'tactic' },
  clearance: { id: 'clearance', label: 'Clearance', category: 'tactic' },
  xrayAttack: { id: 'xrayAttack', label: 'X-ray attack', category: 'tactic' },
  trappedPiece: { id: 'trappedPiece', label: 'Trapped piece', category: 'tactic' },
  intermezzo: { id: 'intermezzo', label: 'Intermezzo', category: 'tactic' },
  desperado: { id: 'desperado', label: 'Desperado', category: 'tactic' },
  greekGift: { id: 'greekGift', label: 'Greek gift sacrifice', category: 'attack' },
  exchangeSacrifice: { id: 'exchangeSacrifice', label: 'Exchange sacrifice', category: 'sacrifice' },
  underpromotion: { id: 'underpromotion', label: 'Underpromotion', category: 'endgame' },
  enPassant: { id: 'enPassant', label: 'En passant', category: 'special' },
  hangingPiece: { id: 'hangingPiece', label: 'Hanging piece', category: 'tactic' },
  promotion: { id: 'promotion', label: 'Promotion', category: 'endgame' },
  advancedPawn: { id: 'advancedPawn', label: 'Advanced pawn', category: 'endgame' },
  rookSeventh: { id: 'rookSeventh', label: '7th rank invasion', category: 'positional' }
});

export function coordsOf(square) {
  if (!square || square.length !== 2) return null;
  const f = FILES.indexOf(square[0]);
  const r = Number(square[1]) - 1;
  if (f < 0 || r < 0 || r > 7) return null;
  return [f, r];
}

export function squareAt(f, r) {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return `${FILES[f]}${r + 1}`;
}

export function attackedSquaresFrom(chess, sq, piece) {
  const coords = coordsOf(sq);
  if (!coords || !piece) return [];
  const [f, r] = coords;
  const results = [];
  if (piece.type === 'p') {
    const dir = piece.color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      const target = squareAt(f + df, r + dir);
      if (target) results.push(target);
    }
    return results;
  }
  if (piece.type === 'n') {
    for (const [df, dr] of KNIGHT_DELTAS) {
      const target = squareAt(f + df, r + dr);
      if (target) results.push(target);
    }
    return results;
  }
  if (piece.type === 'k') {
    for (const [df, dr] of KING_DELTAS) {
      const target = squareAt(f + df, r + dr);
      if (target) results.push(target);
    }
    return results;
  }
  const rays = piece.type === 'b' ? BISHOP_RAYS : piece.type === 'r' ? ROOK_RAYS : QUEEN_RAYS;
  for (const [df, dr] of rays) {
    let nf = f + df;
    let nr = r + dr;
    while (nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
      const target = squareAt(nf, nr);
      results.push(target);
      if (chess.get(target)) break;
      nf += df;
      nr += dr;
    }
  }
  return results;
}

export function getAttackers(chess, targetSq, byColor) {
  const attackers = [];
  for (const sq of ALL_SQUARES) {
    const piece = chess.get(sq);
    if (!piece || piece.color !== byColor) continue;
    if (attackedSquaresFrom(chess, sq, piece).includes(targetSq)) {
      attackers.push({ square: sq, piece });
    }
  }
  return attackers;
}

export function findKingSquare(chess, color) {
  for (const sq of ALL_SQUARES) {
    const p = chess.get(sq);
    if (p && p.color === color && p.type === 'k') return sq;
  }
  return null;
}

function isCornerSquare(sq) {
  return sq === 'a1' || sq === 'h1' || sq === 'a8' || sq === 'h8';
}

function isEdgeSquare(sq) {
  const c = coordsOf(sq);
  if (!c) return false;
  return c[0] === 0 || c[0] === 7 || c[1] === 0 || c[1] === 7;
}

function chebyshevDist(sqA, sqB) {
  const a = coordsOf(sqA);
  const b = coordsOf(sqB);
  if (!a || !b) return 99;
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
}

function manhattanDist(sqA, sqB) {
  const a = coordsOf(sqA);
  const b = coordsOf(sqB);
  if (!a || !b) return 99;
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

function squaresStrictlyBetween(sqA, sqB) {
  const a = coordsOf(sqA);
  const b = coordsOf(sqB);
  if (!a || !b) return null;
  const df = b[0] - a[0];
  const dr = b[1] - a[1];
  const stepF = Math.sign(df);
  const stepR = Math.sign(dr);
  const sameLine = df === 0 || dr === 0 || Math.abs(df) === Math.abs(dr);
  if (!sameLine) return null;
  const out = [];
  let f = a[0] + stepF;
  let r = a[1] + stepR;
  while (f !== b[0] || r !== b[1]) {
    out.push(squareAt(f, r));
    f += stepF;
    r += stepR;
  }
  return out;
}

function sliderMatchesDirection(pieceType, sqA, sqB) {
  const a = coordsOf(sqA);
  const b = coordsOf(sqB);
  if (!a || !b) return false;
  const df = Math.abs(b[0] - a[0]);
  const dr = Math.abs(b[1] - a[1]);
  if (pieceType === 'r') return (df === 0 && dr > 0) || (dr === 0 && df > 0);
  if (pieceType === 'b') return df === dr && df > 0;
  if (pieceType === 'q') return df === 0 || dr === 0 || df === dr;
  return false;
}

// ---------------------------------------------------------------------------
// 1. Named Checkmate Patterns (Lichess Mate Themes)
// ---------------------------------------------------------------------------

/**
 * Smothered Mate: a knight delivers checkmate while every adjacent square
 * around the enemy king is occupied by friendly enemy pieces.
 */
export function detectSmotheredMate(chessAfter, move, isCheckmate) {
  if (!isCheckmate || !chessAfter || !move || move.piece !== 'n') return null;
  const enemyColor = move.color === 'w' ? 'b' : 'w';
  const kingSq = findKingSquare(chessAfter, enemyColor);
  if (!kingSq) return null;
  const kingCoords = coordsOf(kingSq);
  if (!kingCoords) return null;
  const [kf, kr] = kingCoords;

  // Every valid neighbor of the enemy king must be blocked by the enemy's own piece.
  let neighborCount = 0;
  for (const [df, dr] of KING_DELTAS) {
    const sq = squareAt(kf + df, kr + dr);
    if (!sq) continue;
    neighborCount += 1;
    const occ = chessAfter.get(sq);
    if (!occ || occ.color !== enemyColor) return null;
  }
  if (neighborCount < 3) return null;
  return { kind: 'smotheredMate', kingSquare: kingSq };
}

/**
 * Arabian Mate: a rook delivers checkmate to a cornered king, supported by a
 * knight two diagonal squares away from the corner (covering the escape square
 * and protecting the rook).
 */
export function detectArabianMate(chessAfter, move, isCheckmate) {
  if (!isCheckmate || !chessAfter || !move || move.piece !== 'r') return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const kingSq = findKingSquare(chessAfter, enemyColor);
  if (!kingSq || !isCornerSquare(kingSq)) return null;
  if (manhattanDist(move.to, kingSq) !== 1) return null;

  const rookSupporters = getAttackers(chessAfter, move.to, moverColor)
    .filter((a) => a.piece.type === 'n');
  for (const supporter of rookSupporters) {
    const sc = coordsOf(supporter.square);
    const kc = coordsOf(kingSq);
    if (sc && kc && Math.abs(sc[0] - kc[0]) === 2 && Math.abs(sc[1] - kc[1]) === 2) {
      return { kind: 'arabianMate', kingSquare: kingSq, knightSquare: supporter.square };
    }
  }
  return null;
}

/**
 * Hook Mate: a rook adjacent to the enemy king delivers checkmate, protected by
 * a knight which is itself protected by a pawn (classic Lichess hookMate).
 */
export function detectHookMate(chessAfter, move, isCheckmate) {
  if (!isCheckmate || !chessAfter || !move || move.piece !== 'r') return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const kingSq = findKingSquare(chessAfter, enemyColor);
  if (!kingSq || manhattanDist(move.to, kingSq) !== 1) return null;

  const knightSupporters = getAttackers(chessAfter, move.to, moverColor)
    .filter((a) => a.piece.type === 'n' && chebyshevDist(a.square, kingSq) === 1);
  for (const knight of knightSupporters) {
    const pawnSupport = getAttackers(chessAfter, knight.square, moverColor)
      .some((a) => a.piece.type === 'p');
    if (pawnSupport) {
      return { kind: 'hookMate', kingSquare: kingSq, knightSquare: knight.square };
    }
  }
  return null;
}

/**
 * Queen Support Mate ("kiss of death"): queen mates right next to the enemy
 * king on the edge while protected by another friendly piece.
 */
export function detectQueenSupportMate(chessAfter, move, isCheckmate) {
  if (!isCheckmate || !chessAfter || !move || move.piece !== 'q') return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const kingSq = findKingSquare(chessAfter, enemyColor);
  if (!kingSq || !isEdgeSquare(kingSq)) return null;
  if (chebyshevDist(move.to, kingSq) !== 1) return null;
  const supporters = getAttackers(chessAfter, move.to, moverColor);
  if (!supporters.length) return null;
  return {
    kind: 'queenSupportMate',
    kingSquare: kingSq,
    supporter: `${PIECE_LABELS[supporters[0].piece.type]} on ${supporters[0].square}`
  };
}

// ---------------------------------------------------------------------------
// 2. Removing the Defender / Capturing the Defender
// ---------------------------------------------------------------------------

/**
 * Detects capturing an enemy piece that was defending another enemy piece (or a
 * critical square) that is now left under-defended and directly attacked by us.
 */
export function detectCapturingDefender(chessBefore, chessAfter, move) {
  if (!chessBefore || !chessAfter || !move || !move.captured) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const capturedPiece = chessBefore.get(move.to);
  if (!capturedPiece || capturedPiece.color !== enemyColor || capturedPiece.type === 'p') return null;

  // Squares the captured enemy piece was defending before it was removed.
  const defendedBefore = attackedSquaresFrom(chessBefore, move.to, capturedPiece);
  let bestTarget = null;

  for (const sq of defendedBefore) {
    if (sq === move.to) continue;
    const victim = chessAfter.get(sq);
    if (!victim || victim.color !== enemyColor || victim.type === 'p' || victim.type === 'k') continue;

    const myAttackersAfter = getAttackers(chessAfter, sq, moverColor);
    if (!myAttackersAfter.length) continue;

    const enemyDefendersBefore = getAttackers(chessBefore, sq, enemyColor).length;
    const enemyDefendersAfter = getAttackers(chessAfter, sq, enemyColor).length;
    if (enemyDefendersAfter >= enemyDefendersBefore) continue;

    const victimVal = PIECE_VALUES[victim.type];
    const minAttacker = Math.min(...myAttackersAfter.map((a) => PIECE_VALUES[a.piece.type]));
    // Victim is now truly loose (undefended, fewer defenders than attackers, or attacked by a lesser piece).
    if (enemyDefendersAfter === 0 || myAttackersAfter.length > enemyDefendersAfter || minAttacker < victimVal) {
      if (!bestTarget || victimVal > bestTarget.value) {
        bestTarget = {
          kind: 'capturingDefender',
          removedDefender: `${PIECE_LABELS[capturedPiece.type]} on ${move.to}`,
          exposedTarget: `${PIECE_LABELS[victim.type]} on ${sq}`,
          exposedSquare: sq,
          value: victimVal
        };
      }
    }
  }
  return bestTarget;
}

// ---------------------------------------------------------------------------
// 3. Deflection & Attraction (Decoy)
// ---------------------------------------------------------------------------

/**
 * Deflection: attacking or luring an enemy piece that is the sole defender of
 * another valuable enemy piece, forcing it to abandon its defensive duty.
 */
export function detectDeflection(chessAfter, move, replyMove = null) {
  if (!chessAfter || !move) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const movedPiece = chessAfter.get(move.to);
  if (!movedPiece) return null;

  // Check if the moved piece attacks an enemy defender (or forces a capture by it).
  const attackedByMoved = attackedSquaresFrom(chessAfter, move.to, movedPiece);
  const candidates = [];

  for (const sq of attackedByMoved) {
    const target = chessAfter.get(sq);
    if (!target || target.color !== enemyColor || target.type === 'p') continue;
    // Is this enemy piece defending another valuable enemy piece?
    const guardedSquares = attackedSquaresFrom(chessAfter, sq, target);
    for (const guardedSq of guardedSquares) {
      if (guardedSq === move.to) continue;
      const guarded = chessAfter.get(guardedSq);
      if (!guarded || guarded.color !== enemyColor || guarded.type === 'p' || guarded.type === 'k') continue;
      const defendersOfGuarded = getAttackers(chessAfter, guardedSq, enemyColor);
      const myPressureOnGuarded = getAttackers(chessAfter, guardedSq, moverColor);
      // Sole defender (or tied) while we already pressure the guarded piece!
      if (defendersOfGuarded.length === 1 && myPressureOnGuarded.length >= 1) {
        const myVal = PIECE_VALUES[movedPiece.type];
        const targetVal = PIECE_VALUES[target.type];
        const isForcing = target.type === 'k'
          || myVal <= targetVal
          || getAttackers(chessAfter, move.to, moverColor).length > 0
          || (replyMove && replyMove.from === sq && replyMove.to === move.to);
        if (isForcing) {
          candidates.push({
            kind: 'deflection',
            defender: target.type === 'k' ? 'king' : `${PIECE_LABELS[target.type]} on ${sq}`,
            guarded: `${PIECE_LABELS[guarded.type]} on ${guardedSq}`,
            score: PIECE_VALUES[guarded.type] + (replyMove && replyMove.from === sq ? 20 : 0)
          });
        }
      }
    }
  }

  // Also check direct decoy/deflection via replyMove: opponent's best reply
  // captures our moved piece using a piece that was defending a valuable piece!
  if (replyMove && replyMove.to === move.to) {
    const responder = chessAfter.get(replyMove.from);
    if (responder && responder.color === enemyColor && responder.type !== 'p') {
      const guardedSquares = attackedSquaresFrom(chessAfter, replyMove.from, responder);
      for (const guardedSq of guardedSquares) {
        if (guardedSq === move.to) continue;
        const guarded = chessAfter.get(guardedSq);
        if (!guarded || guarded.color !== enemyColor || guarded.type === 'p' || guarded.type === 'k') continue;
        const defenders = getAttackers(chessAfter, guardedSq, enemyColor);
        const myAttackers = getAttackers(chessAfter, guardedSq, moverColor);
        if (defenders.length === 1 && myAttackers.length >= 1) {
          candidates.push({
            kind: 'deflection',
            defender: responder.type === 'k' ? 'king' : `${PIECE_LABELS[responder.type]} on ${replyMove.from}`,
            guarded: `${PIECE_LABELS[guarded.type]} on ${guardedSq}`,
            score: PIECE_VALUES[guarded.type] + 25
          });
        }
      }
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

/**
 * Attraction / Decoy: sacrificing or offering a piece on a square where the
 * enemy king or queen is lured onto an exposed square (e.g. Qxh7+ / Bxf7+ /
 * Rxc6+ drawing the king/queen into a fork, skewer, or checkmate net).
 */
export function detectAttraction(chessAfter, move, replyPlay = null, afterCp = null) {
  if (!chessAfter || !move || !replyPlay?.move) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const movedPiece = chessAfter.get(move.to);
  if (!movedPiece || movedPiece.type === 'p') return null;

  // Opponent's engine-best reply captures our moved piece with the King or Queen
  // onto `move.to`, while our evaluation remains strong (decoy sacrifice!).
  const reply = replyPlay.move;
  if (reply.to !== move.to || !['k', 'q'].includes(reply.piece)) return null;

  const mySupporters = getAttackers(chessAfter, move.to, moverColor);
  const isSacrificeOffer = mySupporters.length === 0 || PIECE_VALUES[movedPiece.type] >= 3;
  if (!isSacrificeOffer) return null;

  // Verify mover still stands well (attraction works!) and has a tactical follow-up (check/fork/capture) on the lured piece.
  if (afterCp !== null && afterCp < 80) return null;
  let hasFollowup = false;
  try {
    const followups = replyPlay.chess.moves({ verbose: true });
    for (const cand of followups) {
      if (cand.san.includes('+') || cand.san.includes('#') || (cand.captured && PIECE_VALUES[cand.captured] >= 3)) {
        hasFollowup = true;
        break;
      }
    }
  } catch (_error) {
    hasFollowup = false;
  }
  if (!hasFollowup) return null;

  return {
    kind: 'attraction',
    luredPiece: reply.piece === 'k' ? 'king' : 'queen',
    lureSquare: move.to,
    sacrificed: PIECE_LABELS[movedPiece.type]
  };
}

// ---------------------------------------------------------------------------
// 4. Overloading
// ---------------------------------------------------------------------------

/**
 * Overloading: our move creates a second simultaneous threat against a piece
 * that shares the exact same sole enemy defender as another already-attacked
 * enemy piece, so that defender cannot guard both.
 */
export function detectOverloading(chessBefore, chessAfter, move) {
  if (!chessBefore || !chessAfter || !move) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const movedPiece = chessAfter.get(move.to);
  if (!movedPiece) return null;

  // Map each enemy defender -> list of enemy pieces (>= minor) it is SOLELY defending that we attack.
  const defenderLoad = new Map();
  const movedAttacks = new Set(attackedSquaresFrom(chessAfter, move.to, movedPiece));

  for (const sq of ALL_SQUARES) {
    const piece = chessAfter.get(sq);
    if (!piece || piece.color !== enemyColor || piece.type === 'k' || piece.type === 'p') continue;
    const myAttackers = getAttackers(chessAfter, sq, moverColor);
    if (!myAttackers.length) continue;
    const defenders = getAttackers(chessAfter, sq, enemyColor);
    if (defenders.length !== 1) continue;
    const defSq = defenders[0].square;
    const defPiece = defenders[0].piece;
    if (defPiece.type === 'p') continue;
    const list = defenderLoad.get(defSq) || { defender: defPiece, square: defSq, duties: [] };
    list.duties.push({
      square: sq,
      piece,
      value: PIECE_VALUES[piece.type],
      hitByMove: movedAttacks.has(sq)
    });
    defenderLoad.set(defSq, list);
  }

  for (const entry of defenderLoad.values()) {
    if (entry.duties.length < 2) continue;
    if (!entry.duties.some((d) => d.hitByMove)) continue;
    entry.duties.sort((a, b) => b.value - a.value);
    const [dutyA, dutyB] = entry.duties;
    return {
      kind: 'overloading',
      defender: `${PIECE_LABELS[entry.defender.type]} on ${entry.square}`,
      dutyA: `${PIECE_LABELS[dutyA.piece.type]} on ${dutyA.square}`,
      dutyB: `${PIECE_LABELS[dutyB.piece.type]} on ${dutyB.square}`
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 5. Interference
// ---------------------------------------------------------------------------

/**
 * Interference: placing a piece between an enemy sliding defender (B/R/Q) and
 * the enemy piece it was defending, severing the defensive ray so the target
 * becomes undefended or under-defended.
 */
export function detectInterference(chessBefore, chessAfter, move) {
  if (!chessBefore || !chessAfter || !move) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';

  for (const sq of ALL_SQUARES) {
    const slider = chessBefore.get(sq);
    if (!slider || slider.color !== enemyColor || !['b', 'r', 'q'].includes(slider.type)) continue;
    if (!sliderMatchesDirection(slider.type, sq, move.to)) continue;

    const beforeAttacks = attackedSquaresFrom(chessBefore, sq, slider);
    if (!beforeAttacks.includes(move.to)) continue;

    // Look past `move.to` along the same ray on `chessBefore` to see what `slider` defended!
    const a = coordsOf(sq);
    const m = coordsOf(move.to);
    if (!a || !m) continue;
    const df = Math.sign(m[0] - a[0]);
    const dr = Math.sign(m[1] - a[1]);
    let nf = m[0] + df;
    let nr = m[1] + dr;
    while (nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
      const beyondSq = squareAt(nf, nr);
      const beyondBefore = chessBefore.get(beyondSq);
      if (beyondBefore) {
        if (beyondBefore.color === enemyColor && beyondBefore.type !== 'p' && beyondBefore.type !== 'k') {
          const defendersBefore = getAttackers(chessBefore, beyondSq, enemyColor).length;
          const defendersAfter = getAttackers(chessAfter, beyondSq, enemyColor).length;
          const myAttackersAfter = getAttackers(chessAfter, beyondSq, moverColor).length;
          if (defendersAfter < defendersBefore && myAttackersAfter > 0 && (defendersAfter === 0 || myAttackersAfter > defendersAfter)) {
            return {
              kind: 'interference',
              blockedSlider: `${PIECE_LABELS[slider.type]} on ${sq}`,
              cutOffPiece: `${PIECE_LABELS[beyondBefore.type]} on ${beyondSq}`,
              square: move.to
            };
          }
        }
        break;
      }
      nf += df;
      nr += dr;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 6. X-Ray Attack / X-Ray Defense
// ---------------------------------------------------------------------------

/**
 * X-Ray Attack: a slider (B/R/Q) lands on a line where an enemy piece sits
 * between our slider and a second critical square (either a friendly piece we
 * X-ray defend through an enemy attacker, or an enemy back-rank / valuable
 * piece behind an enemy defender).
 */
export function detectXRayAttack(chessAfter, move) {
  if (!chessAfter || !move || !['b', 'r', 'q'].includes(move.piece)) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const coords = coordsOf(move.to);
  if (!coords) return null;
  const [f, r] = coords;
  const rays = move.piece === 'b' ? BISHOP_RAYS : move.piece === 'r' ? ROOK_RAYS : QUEEN_RAYS;

  for (const [df, dr] of rays) {
    let nf = f + df;
    let nr = r + dr;
    let first = null;
    let second = null;
    while (nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
      const sq = squareAt(nf, nr);
      const occ = chessAfter.get(sq);
      if (occ) {
        if (!first) first = { square: sq, piece: occ };
        else { second = { square: sq, piece: occ }; break; }
      }
      nf += df;
      nr += dr;
    }
    if (!first || !second) continue;

    // X-ray defense: our slider looks THROUGH an enemy slider/piece to defend a friendly piece that the enemy piece is attacking!
    if (
      first.piece.color === enemyColor &&
      second.piece.color === moverColor &&
      second.piece.type !== 'p' &&
      second.piece.type !== 'k' &&
      attackedSquaresFrom(chessAfter, first.square, first.piece).includes(second.square)
    ) {
      return {
        kind: 'xrayAttack',
        mode: 'defense',
        through: `${PIECE_LABELS[first.piece.type]} on ${first.square}`,
        target: `${PIECE_LABELS[second.piece.type]} on ${second.square}`
      };
    }

    // X-ray attack through a same-value or enemy slider onto the king or queen behind it (e.g. R-vs-R on the back rank).
    if (
      first.piece.color === enemyColor &&
      second.piece.color === enemyColor &&
      first.piece.type === move.piece &&
      (second.piece.type === 'k' || second.piece.type === 'q')
    ) {
      return {
        kind: 'xrayAttack',
        mode: 'attack',
        through: `${PIECE_LABELS[first.piece.type]} on ${first.square}`,
        target: second.piece.type === 'k' ? 'king' : `${PIECE_LABELS[second.piece.type]} on ${second.square}`
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 7. Trapped Piece
// ---------------------------------------------------------------------------

/**
 * Trapped Piece: after our move, an enemy minor or major piece (>=3 points) is
 * directly attacked (or was just boxed in by our move) and has NO safe legal
 * escape square (every legal move of that piece either gets captured at a
 * material loss or does not exist).
 */
export function detectTrappedPiece(chessBefore, chessAfter, move) {
  if (!chessBefore || !chessAfter || !move) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  if (chessAfter.isCheck()) return null;

  let enemyMoves = [];
  try {
    enemyMoves = chessAfter.moves({ verbose: true });
  } catch (_error) {
    return null;
  }

  let bestTrapped = null;
  const movedAttacks = new Set(attackedSquaresFrom(chessAfter, move.to, chessAfter.get(move.to)));

  for (const sq of ALL_SQUARES) {
    const victim = chessAfter.get(sq);
    if (!victim || victim.color !== enemyColor || victim.type === 'p' || victim.type === 'k') continue;
    const victimVal = PIECE_VALUES[victim.type];

    // Check whether our move directly attacks this piece OR newly sealed an escape square near it.
    const attacksOnVictim = getAttackers(chessAfter, sq, moverColor);
    if (!attacksOnVictim.length) continue;
    const minAttackerVal = Math.min(...attacksOnVictim.map((a) => PIECE_VALUES[a.piece.type]));
    const enemyDefenders = getAttackers(chessAfter, sq, enemyColor);
    const inRealDanger = enemyDefenders.length === 0 || minAttackerVal < victimVal || attacksOnVictim.length > enemyDefenders.length;
    if (!inRealDanger) continue;

    // Must have been influenced by our move (either we attack it directly, or we cut off one of its retreats).
    const beforeMovesForPiece = (() => {
      try {
        const parts = chessBefore.fen().split(' ');
        parts[1] = enemyColor;
        parts[3] = '-';
        const probe = new Chess(parts.join(' '));
        return probe.moves({ square: sq, verbose: true });
      } catch (_error) {
        return [];
      }
    })();
    const afterMovesForPiece = enemyMoves.filter((m) => m.from === sq);
    const blockedRetreat = beforeMovesForPiece.length > afterMovesForPiece.length;
    if (!movedAttacks.has(sq) && !blockedRetreat) continue;

    // Evaluate whether ANY legal move of `victim` reaches a safe square (not immediately losing material).
    let hasSafeEscape = false;
    for (const esc of afterMovesForPiece) {
      // Capturing an equal-or-greater piece is a real escape / trade.
      if (esc.captured && PIECE_VALUES[esc.captured] >= victimVal) {
        hasSafeEscape = true;
        break;
      }
      try {
        const sim = new Chess(chessAfter.fen());
        sim.move({ from: esc.from, to: esc.to, promotion: esc.promotion || 'q' });
        const myReplies = getAttackers(sim, esc.to, moverColor);
        const enemySupport = getAttackers(sim, esc.to, enemyColor);
        const minReplyVal = myReplies.length ? Math.min(...myReplies.map((a) => PIECE_VALUES[a.piece.type])) : 99;
        const capBonus = esc.captured ? PIECE_VALUES[esc.captured] : 0;
        const safeHere = myReplies.length === 0 || (enemySupport.length > 0 && minReplyVal >= victimVal - capBonus);
        if (safeHere) {
          hasSafeEscape = true;
          break;
        }
      } catch (_error) {
        hasSafeEscape = true;
        break;
      }
    }

    if (!hasSafeEscape && (afterMovesForPiece.length <= 4 || victimVal >= 5)) {
      if (!bestTrapped || victimVal > bestTrapped.value) {
        bestTrapped = {
          kind: 'trappedPiece',
          trapped: `${PIECE_LABELS[victim.type]} on ${sq}`,
          square: sq,
          value: victimVal
        };
      }
    }
  }
  return bestTrapped;
}

// ---------------------------------------------------------------------------
// 8. Intermezzo (Zwischenzug) & Desperado
// ---------------------------------------------------------------------------

/**
 * Intermezzo (Zwischenzug): opponent just captured a non-pawn piece on `prevRec`
 * (or offered a direct trade), and instead of immediately recapturing on that
 * square, the player inserts an in-between check or stronger forcing threat!
 */
export function detectIntermezzo(chessBefore, chessAfter, move, prevRec, afterCp = null) {
  if (!chessBefore || !chessAfter || !move || !prevRec) return null;
  if (prevRec.color === move.color) return null;
  const prevCaptured = Boolean(prevRec.captured || /x/.test(String(prevRec.san || '')));
  if (!prevCaptured || !prevRec.uci || prevRec.uci.length < 4) return null;

  const recaptureSq = prevRec.uci.slice(2, 4);
  if (move.to === recaptureSq) return null; // Actually recaptured normally.

  // Verify the player COULD have recaptured on `recaptureSq` before playing the intermezzo.
  const couldRecapture = getAttackers(chessBefore, recaptureSq, move.color).length > 0;
  if (!couldRecapture) return null;

  const isCheck = chessAfter.isCheck();
  const enemyColor = move.color === 'w' ? 'b' : 'w';
  const attacksQueenOrMate = attackedSquaresFrom(chessAfter, move.to, chessAfter.get(move.to))
    .some((sq) => {
      const occ = chessAfter.get(sq);
      return occ && occ.color === enemyColor && occ.type === 'q';
    });

  if (!isCheck && !attacksQueenOrMate) return null;
  if (afterCp !== null && afterCp < -50) return null;

  return {
    kind: 'intermezzo',
    recaptureSquare: recaptureSq,
    isCheck
  };
}

/**
 * Desperado: a piece that was already hanging / attacked by a lesser piece or
 * outnumbered before our move grabs an enemy piece (or pawn) on the way out
 * instead of retreating passively.
 */
export function detectDesperado(chessBefore, chessAfter, move) {
  if (!chessBefore || !chessAfter || !move || !move.captured) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const pieceBefore = chessBefore.get(move.from);
  if (!pieceBefore || pieceBefore.type === 'p' || pieceBefore.type === 'k') return null;

  const myVal = PIECE_VALUES[pieceBefore.type];
  const capVal = PIECE_VALUES[move.captured];
  // Piece was already under serious attack on `move.from` before moving.
  const attackersBefore = getAttackers(chessBefore, move.from, enemyColor);
  if (!attackersBefore.length) return null;
  const defendersBefore = getAttackers(chessBefore, move.from, moverColor);
  const minAttackerBefore = Math.min(...attackersBefore.map((a) => PIECE_VALUES[a.piece.type]));
  const wasDoomed = defendersBefore.length === 0 || minAttackerBefore < myVal;
  if (!wasDoomed) return null;

  // And on the destination square, our piece is STILL en prise (it sacrificed itself for whatever it could grab!).
  const attackersAfter = getAttackers(chessAfter, move.to, enemyColor);
  const defendersAfter = getAttackers(chessAfter, move.to, moverColor);
  const stillEnPrise = attackersAfter.length > 0 && (defendersAfter.length === 0 || Math.min(...attackersAfter.map((a) => PIECE_VALUES[a.piece.type])) < myVal);
  if (!stillEnPrise || capVal >= myVal) return null;

  return {
    kind: 'desperado',
    piece: PIECE_LABELS[pieceBefore.type],
    captured: PIECE_LABELS[move.captured],
    to: move.to
  };
}

// ---------------------------------------------------------------------------
// 9. Clearance
// ---------------------------------------------------------------------------

/**
 * Clearance: moving a piece off a square or line so that a friendly piece can
 * now directly access that exact vacated square with check or a decisive threat,
 * OR opening a line for a friendly heavy piece when it wasn't a direct
 * discovered attack on a piece (e.g. vacating a square for a knight/queen).
 */
export function detectClearance(chessBefore, chessAfter, move, nextOwnMove = null) {
  if (!chessBefore || !chessAfter || !move) return null;
  // If we know the player's next move (`records[index + 2]`) lands directly on
  // the square we just vacated (`move.from`), that's textbook square clearance!
  if (nextOwnMove && nextOwnMove.uci && nextOwnMove.uci.slice(2, 4) === move.from) {
    return {
      kind: 'clearance',
      vacatedSquare: move.from,
      incomingMove: nextOwnMove.san || move.from
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 10. Greek Gift Sacrifice, Exchange Sacrifice, Underpromotion, En Passant
// ---------------------------------------------------------------------------

/**
 * Greek Gift Sacrifice: Bxh7+ (White) or Bxh2+ (Black) against a castled king
 * where the opponent king can take the bishop, yet White/Black has knight +
 * queen ready to attack (Ng5+ / Qh5) and engine approves.
 */
export function detectGreekGift(chessBefore, chessAfter, move, afterCp = null) {
  if (!chessBefore || !chessAfter || !move || move.piece !== 'b' || move.captured !== 'p') return null;
  const targetSq = move.color === 'w' ? 'h7' : 'h2';
  const expectedKingSq = move.color === 'w' ? 'g8' : 'g1';
  if (move.to !== targetSq) return null;
  if (!chessAfter.isCheck()) return null;

  const enemyColor = move.color === 'w' ? 'b' : 'w';
  if (findKingSquare(chessAfter, enemyColor) !== expectedKingSq) return null;
  if (afterCp !== null && afterCp < 50) return null;

  // Classic Greek gift requires a knight able to jump toward g5/g4 and a queen on the board.
  const hasQueen = ALL_SQUARES.some((sq) => {
    const p = chessAfter.get(sq);
    return p && p.color === move.color && p.type === 'q';
  });
  const hasKnight = ALL_SQUARES.some((sq) => {
    const p = chessAfter.get(sq);
    return p && p.color === move.color && p.type === 'n';
  });
  if (!hasQueen || !hasKnight) return null;

  return { kind: 'greekGift', square: targetSq };
}

/**
 * Exchange Sacrifice: capturing a minor piece (N/B, 3pts) with a Rook (5pts) on
 * a defended square while maintaining a strong engine evaluation.
 */
export function detectExchangeSacrifice(chessBefore, chessAfter, move, afterCp = null) {
  if (!chessBefore || !chessAfter || !move) return null;
  if (move.piece !== 'r' || !['n', 'b'].includes(move.captured || '')) return null;
  const enemyColor = move.color === 'w' ? 'b' : 'w';
  const enemyRecapturers = getAttackers(chessAfter, move.to, enemyColor);
  if (!enemyRecapturers.length) return null;
  if (afterCp !== null && afterCp < 40) return null;

  return {
    kind: 'exchangeSacrifice',
    captured: PIECE_LABELS[move.captured],
    square: move.to
  };
}

export function detectUnderpromotion(move) {
  if (!move?.promotion || move.promotion === 'q') return null;
  return {
    kind: 'underpromotion',
    promoted: PIECE_LABELS[move.promotion] || 'piece',
    square: move.to
  };
}

export function detectEnPassant(move) {
  if (!move || !String(move.flags || '').includes('e')) return null;
  return {
    kind: 'enPassant',
    square: move.to
  };
}

// ---------------------------------------------------------------------------
// Unified Tactical Theme Collector
// ---------------------------------------------------------------------------

/**
 * Runs the full suite of Lichess tactical motif detectors on a played move.
 */
export function detectExtendedTactics({
  chessBefore,
  chessAfter,
  move,
  isCheckmate = false,
  prevRec = null,
  nextOwnRec = null,
  replyPlay = null,
  afterCp = null
}) {
  if (!move || !chessAfter) {
    return {
      smotheredMate: null,
      arabianMate: null,
      hookMate: null,
      queenSupportMate: null,
      capturingDefender: null,
      deflection: null,
      attraction: null,
      overloading: null,
      interference: null,
      xrayAttack: null,
      trappedPiece: null,
      intermezzo: null,
      desperado: null,
      clearance: null,
      greekGift: null,
      exchangeSacrifice: null,
      underpromotion: null,
      enPassant: null
    };
  }

  return {
    smotheredMate: detectSmotheredMate(chessAfter, move, isCheckmate),
    arabianMate: detectArabianMate(chessAfter, move, isCheckmate),
    hookMate: detectHookMate(chessAfter, move, isCheckmate),
    queenSupportMate: detectQueenSupportMate(chessAfter, move, isCheckmate),
    capturingDefender: detectCapturingDefender(chessBefore, chessAfter, move),
    deflection: detectDeflection(chessAfter, move, replyPlay?.move || null),
    attraction: detectAttraction(chessAfter, move, replyPlay, afterCp),
    overloading: detectOverloading(chessBefore, chessAfter, move),
    interference: detectInterference(chessBefore, chessAfter, move),
    xrayAttack: detectXRayAttack(chessAfter, move),
    trappedPiece: detectTrappedPiece(chessBefore, chessAfter, move),
    intermezzo: detectIntermezzo(chessBefore, chessAfter, move, prevRec, afterCp),
    desperado: detectDesperado(chessBefore, chessAfter, move),
    clearance: detectClearance(chessBefore, chessAfter, move, nextOwnRec),
    greekGift: detectGreekGift(chessBefore, chessAfter, move, afterCp),
    exchangeSacrifice: detectExchangeSacrifice(chessBefore, chessAfter, move, afterCp),
    underpromotion: detectUnderpromotion(move),
    enPassant: detectEnPassant(move)
  };
}
