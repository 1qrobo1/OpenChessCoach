import { Chess } from 'chess.js';

export const MATE_THREAT_MESSAGE = 'This walks into a forced checkmate.';
export const FORK_MESSAGE = 'This move allows a fork.';
export const MATERIAL_LOSS_MESSAGE = 'This blunders material. Look at what your opponent can play.';
export const MISS_THREAT_MESSAGE = 'This misses a tactical chance and lets your opponent take over.';
export const GENERIC_THREAT_MESSAGE = 'This hands your opponent a strong reply. Look at what your opponent can play.';

export const PROGRESSIVE_DISCLOSURE_TYPES = new Set(['mistake', 'miss', 'blunder']);

const PIECE_VALUES = Object.freeze({
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100
});

const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/i;

export function isProgressiveDisclosureMove(record, effectiveType = null) {
  const type = effectiveType || record?.classification?.type;
  return Boolean(record) && PROGRESSIVE_DISCLOSURE_TYPES.has(type);
}

function normalizePv(pv) {
  if (!pv) return [];
  if (typeof pv === 'string') {
    return pv.trim().split(/\s+/).filter((tok) => UCI_MOVE_RE.test(tok));
  }
  if (!Array.isArray(pv)) return [];
  return pv.map((tok) => String(tok || '').trim()).filter((tok) => UCI_MOVE_RE.test(tok));
}

function parseMateFromScore(score) {
  if (!score) return null;
  const text = String(score).trim();
  const match = text.match(/#\s*M?\s*([+-]?\d+)/i);
  if (match) {
    const val = Number(match[1]);
    return Number.isFinite(val) ? val : null;
  }
  if (/#\s*-\s*$/.test(text)) return -1;
  return null;
}

function materialBalance(chess, perspective) {
  let total = 0;
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece || piece.type === 'k') continue;
      const value = PIECE_VALUES[piece.type] || 0;
      total += piece.color === perspective ? value : -value;
    }
  }
  return total;
}

export function isOpponentForcedMate(blundererColor, evalObj) {
  if (!evalObj) return false;
  const scoreText = String(evalObj.score || '').trim();
  if (scoreText && /#\s*-/.test(scoreText)) {
    if (blundererColor === 'w') return true;
    if (evalObj.rawCp == null && evalObj.mate == null && !/#M/i.test(scoreText)) return true;
  }

  const mateVal = Number.isFinite(Number(evalObj.mate))
    ? Number(evalObj.mate)
    : parseMateFromScore(scoreText);
  if (mateVal !== null && Number.isFinite(mateVal)) {
    if (blundererColor === 'w' && mateVal < 0) return true;
    if (blundererColor === 'b' && mateVal > 0) return true;
  }

  const rawCp = Number(evalObj.rawCp);
  if (Number.isFinite(rawCp)) {
    if (blundererColor === 'w' && rawCp <= -9900) return true;
    if (blundererColor === 'b' && rawCp >= 9900) return true;
  }

  return false;
}

function attackedSquaresFrom(chess, square) {
  const piece = chess.get(square);
  if (!piece) return [];
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const squares = [];
  const inBounds = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
  const toSq = (f, r) => `${String.fromCharCode(97 + f)}${r + 1}`;

  const addRay = (df, dr) => {
    let f = file + df;
    let r = rank + dr;
    while (inBounds(f, r)) {
      const sq = toSq(f, r);
      squares.push(sq);
      if (chess.get(sq)) break;
      f += df;
      r += dr;
    }
  };

  if (piece.type === 'p') {
    const dr = piece.color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      if (inBounds(file + df, rank + dr)) squares.push(toSq(file + df, rank + dr));
    }
  } else if (piece.type === 'n') {
    for (const [df, dr] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      if (inBounds(file + df, rank + dr)) squares.push(toSq(file + df, rank + dr));
    }
  } else if (piece.type === 'b') {
    for (const [df, dr] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) addRay(df, dr);
  } else if (piece.type === 'r') {
    for (const [df, dr] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) addRay(df, dr);
  } else if (piece.type === 'q') {
    for (const [df, dr] of [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]]) addRay(df, dr);
  } else if (piece.type === 'k') {
    for (let df = -1; df <= 1; df += 1) {
      for (let dr = -1; dr <= 1; dr += 1) {
        if (df === 0 && dr === 0) continue;
        if (inBounds(file + df, rank + dr)) squares.push(toSq(file + df, rank + dr));
      }
    }
  }
  return squares;
}

function isSquareAttackedBy(chess, square, byColor) {
  if (typeof chess.isAttacked === 'function') {
    return chess.isAttacked(square, byColor);
  }
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece && piece.color === byColor && attackedSquaresFrom(chess, piece.square).includes(square)) {
        return true;
      }
    }
  }
  return false;
}

function applyUciMove(chess, uci) {
  if (!uci || !UCI_MOVE_RE.test(uci)) return null;
  try {
    return chess.move({
      from: uci.slice(0, 2).toLowerCase(),
      to: uci.slice(2, 4).toLowerCase(),
      ...(uci.length === 5 ? { promotion: uci[4].toLowerCase() } : {})
    });
  } catch (_error) {
    return null;
  }
}

export function detectThreatFork(fenAfterBlunder, replyUci) {
  let board;
  try {
    board = new Chess(fenAfterBlunder);
  } catch (_error) {
    return false;
  }
  const opponentColor = board.turn();
  const blundererColor = opponentColor === 'w' ? 'b' : 'w';
  const move = applyUciMove(board, replyUci);
  if (!move) return false;

  const attacker = board.get(move.to);
  if (!attacker || attacker.color !== opponentColor) return false;
  const attackerValue = PIECE_VALUES[attacker.type] || 0;

  let higherValueTargets = 0;
  let kingAttacked = false;
  let undefendedValuableTargets = 0;

  for (const sq of attackedSquaresFrom(board, move.to)) {
    const target = board.get(sq);
    if (!target || target.color !== blundererColor) continue;
    const targetValue = PIECE_VALUES[target.type] || 0;
    if (target.type === 'k') kingAttacked = true;
    if (targetValue > attackerValue) {
      higherValueTargets += 1;
    } else if (targetValue >= PIECE_VALUES.n && !isSquareAttackedBy(board, sq, blundererColor)) {
      undefendedValuableTargets += 1;
    }
  }

  return higherValueTargets >= 2 || (kingAttacked && undefendedValuableTargets >= 1);
}

export function detectThreatMaterialLoss(fenAfterBlunder, pvMoves) {
  if (!pvMoves.length) return { winsMaterial: false, materialDelta: 0 };
  let initial;
  try {
    initial = new Chess(fenAfterBlunder);
  } catch (_error) {
    return { winsMaterial: false, materialDelta: 0 };
  }
  const opponentColor = initial.turn();
  const blundererColor = opponentColor === 'w' ? 'b' : 'w';
  const balanceBefore = materialBalance(initial, blundererColor);

  const afterFirst = new Chess(fenAfterBlunder);
  const firstMove = applyUciMove(afterFirst, pvMoves[0]);
  if (!firstMove) return { winsMaterial: false, materialDelta: 0 };

  const immediateLoss = balanceBefore - materialBalance(afterFirst, blundererColor);
  const capturedVal = firstMove.captured ? (PIECE_VALUES[firstMove.captured] || 0) : 0;
  const attackerVal = PIECE_VALUES[firstMove.piece] || 0;

  if (pvMoves.length >= 2) {
    const probe = new Chess(fenAfterBlunder);
    let played = 0;
    for (const uci of pvMoves.slice(0, 4)) {
      if (!applyUciMove(probe, uci)) break;
      played += 1;
    }
    if (played >= 2) {
      const pvLoss = balanceBefore - materialBalance(probe, blundererColor);
      return { winsMaterial: pvLoss >= 1, materialDelta: Math.max(0, pvLoss) };
    }
  }

  if (immediateLoss >= 1) {
    const defended = isSquareAttackedBy(afterFirst, firstMove.to, blundererColor);
    if (!defended || capturedVal > attackerVal || immediateLoss >= PIECE_VALUES.n) {
      return { winsMaterial: true, materialDelta: immediateLoss };
    }
  }

  return { winsMaterial: false, materialDelta: Math.max(0, immediateLoss) };
}

/**
 * Resolve tactical threat metadata for a Mistake, Miss, or Blunder.
 * Prefers server-computed `record.tacticalThreat` when valid, and computes
 * an identical client-side translation for saved/cached reviews.
 */
export function analyzeTacticalThreat(record, effectiveType = null) {
  if (!record || !record.fen) return null;
  const type = effectiveType || record.classification?.type;
  if (!PROGRESSIVE_DISCLOSURE_TYPES.has(type)) return null;

  if (record.tacticalThreat && typeof record.tacticalThreat.message === 'string') {
    return record.tacticalThreat;
  }

  let board;
  try {
    board = new Chess(record.fen);
  } catch (_error) {
    return null;
  }

  const pvMoves = normalizePv(record.engineAfter?.pv);
  if (!pvMoves.length && record.engineAfter?.bestMoveUci && UCI_MOVE_RE.test(record.engineAfter.bestMoveUci)) {
    pvMoves.push(record.engineAfter.bestMoveUci);
  }

  const validPv = [];
  const walk = new Chess(record.fen);
  for (const uci of pvMoves) {
    if (!applyUciMove(walk, uci)) break;
    validPv.push(uci);
  }

  const firstUci = validPv[0] || null;
  let firstSan = null;
  let firstGivesMate = false;
  if (firstUci) {
    const probe = new Chess(record.fen);
    const move = applyUciMove(probe, firstUci);
    if (move) {
      firstSan = move.san;
      firstGivesMate = probe.isCheckmate();
    }
  }

  const blundererColor = record.color || (board.turn() === 'w' ? 'b' : 'w');
  const beforeEval = {
    rawCp: record.engineBefore?.rawCp ?? record.classification?.beforeCp,
    mate: record.engineBefore?.mate,
    score: record.engineBefore?.score
  };
  const afterEval = {
    rawCp: record.engineAfter?.rawCp ?? record.classification?.afterCp,
    mate: record.engineAfter?.mate,
    score: record.engineAfter?.score
  };

  const mateThreat = firstGivesMate
    || (isOpponentForcedMate(blundererColor, afterEval) && !isOpponentForcedMate(blundererColor, beforeEval));

  if (mateThreat) {
    return {
      category: 'mate',
      badge: 'Forced mate',
      message: MATE_THREAT_MESSAGE,
      threatMoveUci: firstUci,
      threatMoveSan: firstSan,
      materialDelta: 0
    };
  }

  if (firstUci && detectThreatFork(record.fen, firstUci)) {
    return {
      category: 'fork',
      badge: 'Allows a fork',
      message: FORK_MESSAGE,
      threatMoveUci: firstUci,
      threatMoveSan: firstSan,
      materialDelta: 0
    };
  }

  const { winsMaterial, materialDelta } = detectThreatMaterialLoss(record.fen, validPv);
  if (winsMaterial) {
    return {
      category: 'material',
      badge: 'Loses material',
      message: MATERIAL_LOSS_MESSAGE,
      threatMoveUci: firstUci,
      threatMoveSan: firstSan,
      materialDelta
    };
  }

  return {
    category: 'tactical',
    badge: type === 'miss' ? 'Missed chance' : 'Opponent threat',
    message: type === 'miss' ? MISS_THREAT_MESSAGE : GENERIC_THREAT_MESSAGE,
    threatMoveUci: firstUci,
    threatMoveSan: firstSan,
    materialDelta: 0
  };
}

/**
 * Returns the opponent's punishing reply UCI move (first PV move after the blunder)
 * verified to be legal in `record.fen`, or null when unavailable or hidden.
 */
export function getThreatArrowUci(record, { effectiveType = null, bestMoveRevealed = false, suppressed = false } = {}) {
  if (bestMoveRevealed || suppressed || !isProgressiveDisclosureMove(record, effectiveType)) {
    return null;
  }
  const threat = analyzeTacticalThreat(record, effectiveType);
  const candidate = threat?.threatMoveUci
    || normalizePv(record?.engineAfter?.pv)[0]
    || (UCI_MOVE_RE.test(String(record?.engineAfter?.bestMoveUci || '')) ? record.engineAfter.bestMoveUci : null);
  if (!candidate || !record?.fen) return null;
  try {
    const probe = new Chess(record.fen);
    return applyUciMove(probe, candidate) ? candidate.toLowerCase() : null;
  } catch (_error) {
    return null;
  }
}

/**
 * Formats the engine's top line from before the mistake/blunder as readable SAN moves.
 * Only rendered after the user explicitly clicks "Show Best Move (Space)".
 */
export function formatTopEngineLine(record, fallbackBestSan = null, maxPlies = 5) {
  if (!record?.prevFen) return fallbackBestSan || '';
  const rawPv = normalizePv(record.engineBefore?.pv);
  const bestUci = record.classification?.bestMoveUci || record.engineBefore?.bestMoveUci;
  const movesToWalk = rawPv.length ? rawPv : (bestUci && UCI_MOVE_RE.test(bestUci) ? [bestUci] : []);
  if (!movesToWalk.length) return fallbackBestSan || '';

  try {
    const chess = new Chess(record.prevFen);
    const tokens = [];
    for (const uci of movesToWalk.slice(0, maxPlies)) {
      const moveNumber = chess.moveNumber();
      const turn = chess.turn();
      const played = applyUciMove(chess, uci);
      if (!played) break;
      if (turn === 'w') {
        tokens.push(`${moveNumber}. ${played.san}`);
      } else if (tokens.length === 0) {
        tokens.push(`${moveNumber}… ${played.san}`);
      } else {
        tokens.push(played.san);
      }
    }
    return tokens.join(' ') || fallbackBestSan || '';
  } catch (_error) {
    return fallbackBestSan || '';
  }
}
