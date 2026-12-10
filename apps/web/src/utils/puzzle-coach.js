import { Chess } from 'chess.js';
import { generateCoachFeedback } from './coach-feedback.js';
import { detectExtendedTactics } from './tactics.js';

const PIECE_NAMES = Object.freeze({
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king'
});

const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 });

const THEME_LABELS = Object.freeze({
  fork: 'Fork',
  pin: 'Pin',
  skewer: 'Skewer',
  discoveredAttack: 'Discovered Attack',
  doubleCheck: 'Double Check',
  backRankMate: 'Back-Rank Mate',
  smotheredMate: 'Smothered Mate',
  mateIn1: 'Mate in 1',
  mateIn2: 'Mate in 2',
  mateIn3: 'Mate in 3',
  mate: 'Checkmate',
  sacrifice: 'Sacrifice',
  deflection: 'Deflection',
  attraction: 'Attraction',
  clearance: 'Clearance',
  interference: 'Interference',
  hangingPiece: 'Hanging Piece',
  trappedPiece: 'Trapped Piece',
  promotion: 'Promotion',
  advancedPawn: 'Passed Pawn',
  quietMove: 'Quiet Move',
  zugzwang: 'Zugzwang',
  defensiveMove: 'Defensive Resource',
  exposedKing: 'Exposed King',
  kingsideAttack: 'Kingside Attack',
  queensideAttack: 'Queenside Attack',
  endgame: 'Endgame Technique',
  pawnEndgame: 'Pawn Endgame',
  rookEndgame: 'Rook Endgame',
  bishopEndgame: 'Bishop Endgame',
  knightEndgame: 'Knight Endgame',
  queenEndgame: 'Queen Endgame',
  xRayAttack: 'X-Ray Attack',
  capturingDefender: 'Removing the Defender'
});

function sideName(color) {
  return color === 'b' ? 'Black' : 'White';
}

function oppositeColor(color) {
  return color === 'b' ? 'w' : 'b';
}

function formatThemeTag(raw) {
  const key = String(raw || '').trim();
  if (!key) return '';
  if (THEME_LABELS[key]) return THEME_LABELS[key];
  return key
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function findKingSquare(chess, color) {
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.type === 'k' && sq.color === color) return sq.square;
    }
  }
  return null;
}

function listUndefendedPieces(chess, targetColor) {
  const attackerColor = oppositeColor(targetColor);
  const hanging = [];
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece || piece.color !== targetColor || piece.type === 'k' || piece.type === 'p') continue;
      const attacked = typeof chess.isAttacked === 'function' ? chess.isAttacked(piece.square, attackerColor) : false;
      const defended = typeof chess.isAttacked === 'function' ? chess.isAttacked(piece.square, targetColor) : false;
      if (attacked && !defended) {
        hanging.push({ ...piece, value: PIECE_VALUES[piece.type] || 0 });
      }
    }
  }
  return hanging.sort((a, b) => b.value - a.value);
}

function countKingEscapeSquares(chess, kingColor) {
  const kingSq = findKingSquare(chess, kingColor);
  if (!kingSq) return 8;
  const attacker = oppositeColor(kingColor);
  const file = kingSq.charCodeAt(0) - 97;
  const rank = Number(kingSq[1]) - 1;
  let safe = 0;
  for (let df = -1; df <= 1; df += 1) {
    for (let dr = -1; dr <= 1; dr += 1) {
      if (df === 0 && dr === 0) continue;
      const nf = file + df;
      const nr = rank + dr;
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
      const sq = `${String.fromCharCode(97 + nf)}${nr + 1}`;
      const occupant = chess.get(sq);
      if (occupant && occupant.color === kingColor) continue;
      if (typeof chess.isAttacked === 'function' && chess.isAttacked(sq, attacker)) continue;
      safe += 1;
    }
  }
  return safe;
}

function normalizeCoachSentence(text) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function stripEngineBoilerplate(text) {
  return String(text || '')
    .replace(/\bthe engine['’]s top choice\b/gi, 'the winning continuation')
    .replace(/\bstockfish['’]s top choice\b/gi, 'the winning continuation')
    .replace(/\s+/g, ' ')
    .trim();
}

function materialScore(chess, perspective) {
  let total = 0;
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece || piece.type === 'k') continue;
      const val = PIECE_VALUES[piece.type] || 0;
      total += piece.color === perspective ? val : -val;
    }
  }
  return total;
}

/**
 * Deterministic pre-move coach guidance that inspects the actual board without
 * spoiling the solution move.
 */
export function describePuzzleOpeningCue({ puzzle, fen, playerColor, stepIndex = 0, totalSteps = 1 }) {
  const color = playerColor === 'b' ? 'b' : 'w';
  const opponent = oppositeColor(color);
  const side = sideName(color);
  const themes = (Array.isArray(puzzle?.themes) ? puzzle.themes : []).map((t) => String(t).toLowerCase());

  if (!fen) {
    return {
      badge: `${side} to move`,
      headline: `Find the strongest forcing continuation for ${side.toLowerCase()}.`,
      detail: 'Scan checks, captures, and direct threats before committing to a move.'
    };
  }

  let chess;
  try {
    chess = new Chess(fen);
  } catch (_error) {
    return {
      badge: `${side} to move`,
      headline: `Find the cleanest winning move for ${side.toLowerCase()}.`,
      detail: 'Check forcing moves first: checks, captures, and undefended targets.'
    };
  }

  const legalMoves = chess.moves({ verbose: true });
  const checks = legalMoves.filter((m) => m.san.includes('+') || m.san.includes('#'));
  const captures = legalMoves.filter((m) => Boolean(m.captured));
  const promotions = legalMoves.filter((m) => Boolean(m.promotion));
  const enemyHanging = listUndefendedPieces(chess, opponent);
  const ownHanging = listUndefendedPieces(chess, color);
  const enemyKingEscapes = countKingEscapeSquares(chess, opponent);
  const isEndgame = themes.some((t) => t.includes('endgame') || t.includes('opposition') || t.includes('zugzwang'))
    || chess.board().flat().filter((p) => p && p.type !== 'k' && p.type !== 'p').length <= 4;

  const playerMovesRemaining = Math.max(1, Math.ceil((totalSteps - stepIndex) / 2));

  // Mid-combination cue (after at least one correct player move)
  if (stepIndex > 0) {
    if (chess.inCheck()) {
      return {
        badge: 'Answer the check',
        headline: `${side} is in check — find the only reply that keeps the combination alive.`,
        detail: `${playerMovesRemaining} move${playerMovesRemaining === 1 ? '' : 's'} left in the winning sequence.`
      };
    }
    if (promotions.length > 0) {
      return {
        badge: 'Finish the promotion',
        headline: 'Push the advantage home — watch the promotion square closely.',
        detail: 'Check whether an immediate promotion or a forcing intermezzo seals the point.'
      };
    }
    if (checks.length > 0 && enemyKingEscapes <= 2) {
      return {
        badge: 'Keep the king boxed in',
        headline: `The ${sideName(opponent).toLowerCase()} king has very little air — stay concrete with forcing moves.`,
        detail: `${checks.length} checking move${checks.length === 1 ? '' : 's'} available; don’t let the king escape.`
      };
    }
    return {
      badge: `Step ${Math.floor(stepIndex / 2) + 1}`,
      headline: 'Keep the initiative — find the exact follow-up to complete the tactic.',
      detail: checks.length || captures.length
        ? `Scan your ${checks.length} check${checks.length === 1 ? '' : 's'} and ${captures.length} capture${captures.length === 1 ? '' : 's'} to convert cleanly.`
        : 'Look for the quiet move that seals your opponent’s counterplay.'
    };
  }

  // Initial position cues (never reveal the move or destination square)
  if (chess.inCheck()) {
    return {
      badge: 'Escape with tempo',
      headline: `${side} is in check — find the defensive move that keeps control.`,
      detail: 'Compare king moves, blocks, and captures to see which reply avoids counter-tactics.'
    };
  }

  if (promotions.length > 0) {
    return {
      badge: 'Promotion tactic',
      headline: `A passed pawn is on the doorstep — calculate the winning move for ${side.toLowerCase()}.`,
      detail: 'Check if pushing right away works or if a preparatory forcing move clears the path.'
    };
  }

  if (themes.some((t) => t.includes('mate')) || (enemyKingEscapes <= 1 && checks.length > 0)) {
    return {
      badge: 'Mating net',
      headline: `The ${sideName(opponent).toLowerCase()} king is tightly boxed in (${enemyKingEscapes} safe escape square${enemyKingEscapes === 1 ? '' : 's'}).`,
      detail: `Start with your ${checks.length} available check${checks.length === 1 ? '' : 's'} and look for forcing sequences around the king.`
    };
  }

  if (enemyHanging.length > 0) {
    const loose = enemyHanging[0];
    return {
      badge: 'Loose piece alert',
      headline: `${sideName(opponent)} has an undefended ${PIECE_NAMES[loose.type]} on the board — look for a forcing way to punish it.`,
      detail: checks.length > 0
        ? `Compare direct captures with ${checks.length} forcing check${checks.length === 1 ? '' : 's'} to see if a double attack wins more.`
        : 'Check tactical alignments, forks, and overloaded defenders before grabbing immediately.'
    };
  }

  if (isEndgame) {
    return {
      badge: 'Endgame precision',
      headline: `Exact endgame calculation for ${side.toLowerCase()} — every tempo matters here.`,
      detail: 'Watch king activity, pawn breakthroughs, and opposition before committing.'
    };
  }

  if (ownHanging.length > 0) {
    return {
      badge: 'Sharp counterplay',
      headline: `Your ${PIECE_NAMES[ownHanging[0].type]} is under fire — find the sharpest tactical move for ${side.toLowerCase()}.`,
      detail: 'Sometimes a counter-threat or check beats passive defense; verify both.'
    };
  }

  if (checks.length > 0 || captures.length > 0) {
    return {
      badge: `${side} to move`,
      headline: `Scan forcing lines for ${side.toLowerCase()} — ${checks.length} check${checks.length === 1 ? '' : 's'} and ${captures.length} capture${captures.length === 1 ? '' : 's'} are on the board.`,
      detail: totalSteps > 1
        ? `Calculate ${Math.ceil(totalSteps / 2)} move${Math.ceil(totalSteps / 2) === 1 ? '' : 's'} deep; every opponent reply plays automatically.`
        : 'Look for aligned pieces, weak back ranks, and overloaded defenders.'
    };
  }

  return {
    badge: `${side} to move`,
    headline: `Look for a subtle positional or tactical strike for ${side.toLowerCase()}.`,
    detail: 'When no immediate capture jumps out, check quiet threats, zugzwang, and piece coordination.'
  };
}

/**
 * Deterministic coach feedback immediately after the player plays a correct move
 * in the puzzle line.
 */
export function describePuzzleCorrectStep({ prevFen, fenAfter, move, puzzle, stepIndex = 0, totalSteps = 1 }) {
  const san = move?.san || '';
  const uci = move?.uci || (move?.from && move?.to ? `${move.from}${move.to}${move.promotion || ''}` : '');
  const color = move?.color === 'b' ? 'b' : 'w';

  let feedback = null;
  try {
    feedback = generateCoachFeedback({
      prevFen,
      fen: fenAfter,
      san,
      uci,
      color,
      classification: {
        type: 'best',
        bestMove: san,
        bestMoveUci: uci,
        winDrop: 0
      },
      themes: puzzle?.themes || []
    });
  } catch (_error) {
    feedback = null;
  }

  let extended = null;
  try {
    if (prevFen && fenAfter && uci.length >= 4) {
      extended = detectExtendedTactics({
        prevFen,
        fen: fenAfter,
        uci,
        san,
        color
      });
    }
  } catch (_error) {
    extended = null;
  }

  const remaining = Math.max(0, totalSteps - (stepIndex + 1));
  const headline = normalizeCoachSentence(stripEngineBoilerplate(feedback?.headline))
    || (san ? `${san} keeps the winning tactic on track!` : 'Accurate move!');

  let detail = normalizeCoachSentence(stripEngineBoilerplate(feedback?.detail));
  if (!detail) {
    if (extended?.motif) {
      detail = `Nice ${formatThemeTag(extended.motif).toLowerCase()} — ${remaining > 0 ? 'opponent is forced to respond.' : 'that seals the tactic.'}`;
    } else if (remaining > 0) {
      detail = 'That keeps maximum pressure on your opponent — watch their forced reply.';
    } else {
      detail = 'Clean execution — the opponent has no defense left.';
    }
  }

  return {
    headline,
    detail,
    motif: feedback?.motif || extended?.motif || ''
  };
}

/**
 * Deterministic coach diagnosis for an incorrect puzzle attempt — grounded
 * immediately in board geometry, then enriched once Stockfish returns a refutation.
 */
export function describePuzzleWrongMove({ prevFen, fenAfter, move, refutation = null, refutationLoading = false }) {
  const san = move?.san || 'That move';
  const uci = move?.uci || (move?.from && move?.to ? `${move.from}${move.to}${move.promotion || ''}` : '');
  const color = move?.color === 'b' ? 'b' : 'w';
  const opponent = oppositeColor(color);

  let boardBefore = null;
  let boardAfter = null;
  try {
    if (prevFen) boardBefore = new Chess(prevFen);
    if (fenAfter) boardAfter = new Chess(fenAfter);
  } catch (_error) {
    boardBefore = null;
    boardAfter = null;
  }

  const reasons = [];

  // 1. Check if the moved piece landed on a square where it can be captured unfavorably
  if (boardAfter && move?.to) {
    const movedPiece = boardAfter.get(move.to);
    if (movedPiece && movedPiece.color === color && movedPiece.type !== 'k') {
      const attacked = typeof boardAfter.isAttacked === 'function' && boardAfter.isAttacked(move.to, opponent);
      const defended = typeof boardAfter.isAttacked === 'function' && boardAfter.isAttacked(move.to, color);
      if (attacked && !defended) {
        reasons.push(`${san} leaves your ${PIECE_NAMES[movedPiece.type]} undefended on ${move.to}.`);
      } else if (attacked && defended) {
        const oppMoves = boardAfter.moves({ verbose: true }).filter((m) => m.to === move.to);
        const cheaperCapture = oppMoves.find((m) => (PIECE_VALUES[m.piece] || 0) < (PIECE_VALUES[movedPiece.type] || 0));
        if (cheaperCapture) {
          reasons.push(`${san} steps into capture by a lesser ${PIECE_NAMES[cheaperCapture.piece]} (${cheaperCapture.san}).`);
        }
      }
    }
  }

  // 2. Check if the opponent now has an immediate checkmate or winning capture
  if (boardAfter && reasons.length === 0) {
    const oppMoves = boardAfter.moves({ verbose: true });
    const oppMate = oppMoves.find((m) => m.san.includes('#'));
    if (oppMate) {
      reasons.push(`${san} allows an immediate checkmate with ${oppMate.san}!`);
    } else {
      const ownHanging = listUndefendedPieces(boardAfter, color);
      if (ownHanging.length > 0) {
        const target = ownHanging[0];
        reasons.push(`After ${san}, your ${PIECE_NAMES[target.type]} on ${target.square} is left hanging.`);
      }
    }
  }

  // 3. Inspect Stockfish refutation concretely if available
  let refutationNote = '';
  if (refutation?.san && boardAfter) {
    let refMove = null;
    let afterRef = null;
    try {
      afterRef = new Chess(fenAfter);
      if (refutation.bestMoveUci && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(refutation.bestMoveUci)) {
        refMove = afterRef.move({
          from: refutation.bestMoveUci.slice(0, 2).toLowerCase(),
          to: refutation.bestMoveUci.slice(2, 4).toLowerCase(),
          ...(refutation.bestMoveUci[4] ? { promotion: refutation.bestMoveUci[4].toLowerCase() } : {})
        });
      }
    } catch (_error) {
      refMove = null;
    }

    const scoreSuffix = refutation.score ? ` (${refutation.score})` : '';
    if (afterRef?.isCheckmate()) {
      refutationNote = `Opponent answers with ${refutation.san} — checkmate${scoreSuffix}.`;
    } else if (refMove?.captured) {
      refutationNote = `Opponent punishes it with ${refutation.san}${scoreSuffix}, winning the ${PIECE_NAMES[refMove.captured]} on ${refMove.to}.`;
    } else if (afterRef?.inCheck()) {
      refutationNote = `Opponent seizes the initiative with ${refutation.san}${scoreSuffix}, forcing your king to respond.`;
    } else {
      refutationNote = `Opponent escapes with ${refutation.san}${scoreSuffix} and neutralizes your tactic.`;
    }
  } else if (refutationLoading) {
    refutationNote = 'Checking the exact opponent refutation with Stockfish…';
  }

  // 4. Fallback concrete board comparison (did player miss a forcing check/capture?)
  if (reasons.length === 0 && boardBefore && !refutationNote) {
    const hadCheck = boardBefore.moves({ verbose: true }).some((m) => m.san.includes('+') || m.san.includes('#'));
    const playedCheck = san.includes('+') || san.includes('#');
    if (hadCheck && !playedCheck) {
      reasons.push(`${san} gives ${sideName(opponent).toLowerCase()} time to defend — check your forcing checks first.`);
    } else if (boardBefore && boardAfter) {
      const matDiff = materialScore(boardAfter, color) - materialScore(boardBefore, color);
      if (matDiff <= 0 && !move?.captured) {
        reasons.push(`${san} is too slow for this tactical position and lets the opponent consolidate.`);
      }
    }
  }

  // Fallback generic coach feedback if needed (never reveals expected answer!)
  if (reasons.length === 0 && !refutationNote && prevFen && fenAfter) {
    try {
      const fb = generateCoachFeedback({
        prevFen,
        fen: fenAfter,
        san,
        uci,
        color,
        classification: { type: 'mistake', winDrop: 18 }
      });
      if (fb?.headline) reasons.push(normalizeCoachSentence(stripEngineBoilerplate(fb.headline)));
    } catch (_error) {
      /* Ignore fallback errors. */
    }
  }

  const headline = reasons[0]
    || (refutation?.san
      ? `${san} lets your opponent reply ${refutation.san}${refutation.score ? ` (${refutation.score})` : ''}.`
      : `${san} misses the forcing winning line.`);
  const detail = refutationNote && !headline.includes(refutation?.san || '___')
    ? refutationNote
    : 'Retry the position and scan forcing checks, captures, and undefended pieces first.';

  return { headline, detail };
}

/**
 * Deterministic post-puzzle coach summary explaining the full solution sequence
 * and core tactical motifs. Used both in PuzzleSolver's completion card and in
 * the Analysis Board puzzle handoff banner.
 */
export function describePuzzleSolutionSummary({ puzzle, line = [], solved = true, reason = '' }) {
  const safeLine = Array.isArray(line) ? line : [];
  const themes = Array.isArray(puzzle?.themes) ? puzzle.themes : [];
  const formattedThemes = [...new Set(
    themes
      .filter((t) => t && !['clubPlayer', 'short', 'long', 'veryLong', 'oneMove', 'middlegame'].includes(t))
      .map(formatThemeTag)
      .filter(Boolean)
  )].slice(0, 3);

  if (!safeLine.length) {
    return {
      headline: solved ? 'Puzzle solved cleanly.' : 'Review the solution line on the analysis board.',
      detail: formattedThemes.length ? `Key themes: ${formattedThemes.join(' · ')}.` : 'Step through the position to see every forcing reply.',
      motifs: formattedThemes
    };
  }

  const playerColor = safeLine[0].color || puzzle?.color || 'w';
  const playerSteps = safeLine.filter((step) => step.color === playerColor);
  const firstStep = playerSteps[0] || safeLine[0];
  const lastStep = playerSteps[playerSteps.length - 1] || safeLine[safeLine.length - 1];

  const firstFeedback = describePuzzleCorrectStep({
    prevFen: firstStep.fenBefore,
    fenAfter: firstStep.fenAfter,
    move: firstStep,
    puzzle,
    stepIndex: 0,
    totalSteps: safeLine.length
  });

  const lastFeedback = lastStep !== firstStep
    ? describePuzzleCorrectStep({
      prevFen: lastStep.fenBefore,
      fenAfter: lastStep.fenAfter,
      move: lastStep,
      puzzle,
      stepIndex: safeLine.length - 1,
      totalSteps: safeLine.length
    })
    : null;

  // Compute net material swing across the full solution line from player's POV
  let materialGain = 0;
  let endsInMate = false;
  try {
    const startBoard = new Chess(safeLine[0].fenBefore);
    const endBoard = new Chess(safeLine[safeLine.length - 1].fenAfter);
    materialGain = materialScore(endBoard, playerColor) - materialScore(startBoard, playerColor);
    endsInMate = endBoard.isCheckmate();
  } catch (_error) {
    materialGain = 0;
  }

  const detectedMotifs = [...formattedThemes];
  if (endsInMate && !detectedMotifs.some((m) => m.toLowerCase().includes('mate'))) {
    detectedMotifs.unshift('Checkmate');
  }
  if (firstFeedback.motif) {
    const label = formatThemeTag(firstFeedback.motif);
    if (label && !detectedMotifs.includes(label)) detectedMotifs.unshift(label);
  }
  if (lastFeedback?.motif) {
    const label = formatThemeTag(lastFeedback.motif);
    if (label && !detectedMotifs.includes(label)) detectedMotifs.push(label);
  }

  let headline;
  if (solved && reason === 'alternate-mate') {
    headline = 'Alternate checkmate found! Any forced mating move solves the puzzle.';
  } else if (endsInMate) {
    headline = lastFeedback?.headline || firstFeedback.headline;
  } else {
    headline = firstFeedback.headline;
  }

  const detailParts = [];
  if (lastFeedback && lastFeedback.headline && lastFeedback.headline !== headline) {
    detailParts.push(`Finish: ${lastFeedback.headline}`);
  } else if (firstFeedback.detail) {
    detailParts.push(firstFeedback.detail);
  }

  if (endsInMate) {
    detailParts.push(`The forced line ends in checkmate after ${safeLine.map((s) => s.san).join(' ')}.`);
  } else if (materialGain >= 2) {
    detailParts.push(`The sequence nets +${materialGain} points of material for ${sideName(playerColor)}.`);
  } else if (safeLine.length > 1) {
    detailParts.push(`Key sequence: ${safeLine.map((s) => s.san).join(' → ')}.`);
  }

  return {
    headline,
    detail: detailParts.filter(Boolean).slice(0, 2).join(' '),
    motifs: detectedMotifs.slice(0, 3)
  };
}
