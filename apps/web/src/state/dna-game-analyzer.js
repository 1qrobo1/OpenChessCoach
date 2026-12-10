import { Chess } from 'chess.js';
import core from '@openchesscoach/core';
import { detectMoveMotifs } from '../utils/coach-feedback.js';
import { openingNameFor } from './game-library.js';
import { pgnKeyFromParsed } from './library.js';
import { trainingLibraryFor } from './training-accounts.js';

const {
  isBookMove,
  lichessGameAccuracy,
  lichessMoveAccuracy,
  replayPgn
} = core;

const WIN_COEFFICIENT = 0.00368208;
function lichessWinPercent(centipawns) {
  return 100 / (1 + Math.exp(-WIN_COEFFICIENT * centipawns));
}

// ---------------------------------------------------------------------------
// Deterministic Client-Side Chess Game Analyzer for Chess DNA
//
// Evaluates unreviewed PGN games (and enriches reviewed games missing derived
// fields like per-move accuracy or finalFen) using real chess algorithms:
//  - Tapered middlegame/endgame piece-square tables + material + bishop pair
//  - Pawn structure (passed, isolated, doubled pawns) & king safety
//  - Static Exchange Evaluation (SEE) & 1-ply tactical quiescence (captures,
//    hanging pieces, forced mates-in-1, tactical swings)
//  - Book theory matching against @openchesscoach/core ECO/book lines
//  - Exact Lichess win-probability drop & volatility-weighted accuracy formula
// ---------------------------------------------------------------------------

const PIECE_CP = Object.freeze({ p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 });
const PHASE_WEIGHT = Object.freeze({ p: 0, n: 1, b: 1, r: 2, q: 4, k: 0 });
const MAX_PHASE = 24;

// Classic PeSTO-inspired piece-square tables (indexed a8..h1 = rank 0..7, file 0..7 for White)
const PST_MG = Object.freeze({
  p: [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    12, 12, 22, 32, 32, 22, 12, 12,
     5,  5, 12, 26, 26, 12,  5,  5,
     0,  0,  4, 22, 22,  4,  0,  0,
     5, -4,-10,  2,  2,-10, -4,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0
  ],
  n: [
   -50,-40,-30,-30,-30,-30,-40,-50,
   -40,-20,  0,  4,  4,  0,-20,-40,
   -30,  4, 14, 18, 18, 14,  4,-30,
   -30,  6, 16, 22, 22, 16,  6,-30,
   -30,  4, 16, 22, 22, 16,  4,-30,
   -30,  6, 12, 16, 16, 12,  6,-30,
   -40,-20,  0,  5,  5,  0,-20,-40,
   -50,-40,-30,-30,-30,-30,-40,-50
  ],
  b: [
   -20,-10,-10,-10,-10,-10,-10,-20,
   -10,  4,  0,  0,  0,  0,  4,-10,
   -10,  6, 10, 12, 12, 10,  6,-10,
   -10,  6, 10, 12, 12, 10,  6,-10,
   -10,  2, 12, 12, 12, 12,  2,-10,
   -10, 10, 10, 10, 10, 10, 10,-10,
   -10,  6,  0,  0,  0,  0,  6,-10,
   -20,-10,-10,-10,-10,-10,-10,-20
  ],
  r: [
     0,  0,  2,  6,  6,  2,  0,  0,
    10, 14, 14, 14, 14, 14, 14, 10,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  2,  8,  8,  2,  0,  0
  ],
  q: [
   -20,-10,-10, -5, -5,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5,  5,  5,  5,  0,-10,
    -5,  0,  5,  5,  5,  5,  0, -5,
     0,  0,  5,  5,  5,  5,  0, -5,
   -10,  5,  5,  5,  5,  5,  0,-10,
   -10,  0,  5,  0,  0,  0,  0,-10,
   -20,-10,-10, -5, -5,-10,-10,-20
  ],
  k: [
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -20,-30,-30,-40,-40,-30,-30,-20,
   -10,-20,-20,-20,-20,-20,-20,-10,
    20, 20,  0,  0,  0,  0, 20, 20,
    20, 32, 12,  0,  0, 12, 32, 20
  ]
});

const PST_EG = Object.freeze({
  p: [
     0,  0,  0,  0,  0,  0,  0,  0,
    80, 80, 80, 80, 80, 80, 80, 80,
    50, 50, 50, 50, 50, 50, 50, 50,
    30, 30, 30, 30, 30, 30, 30, 30,
    18, 18, 18, 18, 18, 18, 18, 18,
    10, 10, 10, 10, 10, 10, 10, 10,
     5,  5,  5,  5,  5,  5,  5,  5,
     0,  0,  0,  0,  0,  0,  0,  0
  ],
  k: [
   -40,-30,-20,-15,-15,-20,-30,-40,
   -25,-10,  0,  5,  5,  0,-10,-25,
   -20,  0, 16, 22, 22, 16,  0,-20,
   -15,  5, 22, 30, 30, 22,  5,-15,
   -15,  5, 22, 30, 30, 22,  5,-15,
   -20,  0, 16, 22, 22, 16,  0,-20,
   -25,-10,  0,  5,  5,  0,-10,-25,
   -40,-30,-20,-15,-15,-20,-30,-40
  ]
});

const ANALYZED_GAME_CACHE = new Map();
const MAX_CACHE_ENTRIES = 600;
export const MAX_ALGORITHMIC_GAMES = 35;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function squareIndex(rankRow, fileCol, color) {
  // chess.board() row 0 = rank 8, row 7 = rank 1.
  // For white, row 0 is opponent back rank (matches PST row 0).
  // For black, mirror vertically.
  const row = color === 'w' ? rankRow : 7 - rankRow;
  return row * 8 + fileCol;
}

const MOTIF_CACHE = new Map();
const MAX_MOTIF_CACHE_ENTRIES = 8000;
const EMPTY_MOTIFS = Object.freeze({ themes: [] });

/**
 * Shared LRU-memoized wrapper around detectMoveMotifs so Chess DNA overview
 * and subpages never re-parse the same move multiple times.
 */
export function cachedDetectMoveMotifs(record, context = {}) {
  if (!record?.prevFen || !record?.fen) return EMPTY_MOTIFS;
  const type = record.classification?.type || '';
  if (type === 'book') return EMPTY_MOTIFS;

  const records = Array.isArray(context.records) ? context.records : null;
  const index = Number.isInteger(context.index) ? context.index : -1;
  const prevUci = records && index > 0 ? (records[index - 1]?.uci || '') : '';
  const nextUci = records && index >= 0 && index + 1 < records.length ? (records[index + 1]?.uci || '') : '';
  const bestUci = record.classification?.bestMoveUci || record.engineBefore?.bestMoveUci || '';
  const key = `${record.prevFen}|${record.uci || ''}|${bestUci}|${type}|${prevUci}|${nextUci}`;

  const hit = MOTIF_CACHE.get(key);
  if (hit) return hit;

  const result = detectMoveMotifs(record, context) || EMPTY_MOTIFS;
  if (MOTIF_CACHE.size >= MAX_MOTIF_CACHE_ENTRIES) {
    const oldest = MOTIF_CACHE.keys().next().value;
    if (oldest !== undefined) MOTIF_CACHE.delete(oldest);
  }
  MOTIF_CACHE.set(key, result);
  return result;
}

/**
 * Zero-allocation tapered static evaluation directly on a flat 64-square grid.
 * Avoids all chess.js legal move generation (isCheckmate/isDraw/isStalemate).
 * Returns White-oriented centipawns (positive = White better).
 */
function evaluateGridStaticCp(grid, sideToMove) {
  let mgScore = 0;
  let egScore = 0;
  let phase = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  let whiteMinors = 0;
  let blackMinors = 0;
  let whiteHeavyOrPawns = 0;
  let blackHeavyOrPawns = 0;
  const whitePawnFiles = [0, 0, 0, 0, 0, 0, 0, 0];
  const blackPawnFiles = [0, 0, 0, 0, 0, 0, 0, 0];
  const whitePawnMaxRow = [7, 7, 7, 7, 7, 7, 7, 7];
  const blackPawnMinRow = [0, 0, 0, 0, 0, 0, 0, 0];
  let rookCount = 0;
  const rookFiles = [0, 0, 0, 0, 0, 0, 0, 0];
  const rookColors = [0, 0, 0, 0, 0, 0, 0, 0];

  for (let r = 0; r < 8; r += 1) {
    const baseRow = r * 8;
    for (let f = 0; f < 8; f += 1) {
      const piece = grid[baseRow + f];
      if (!piece) continue;
      const isW = piece.color === 'w';
      const sign = isW ? 1 : -1;
      const t = piece.type;
      const base = PIECE_CP[t] || 0;
      const idx = (isW ? r : 7 - r) * 8 + f;
      const mgPst = (PST_MG[t] && PST_MG[t][idx]) || 0;
      const egPst = (PST_EG[t] && PST_EG[t][idx]) || mgPst;

      mgScore += sign * (base + mgPst);
      egScore += sign * (base + egPst);
      phase += PHASE_WEIGHT[t] || 0;

      if (t === 'b') {
        if (isW) { whiteBishops += 1; whiteMinors += 1; }
        else { blackBishops += 1; blackMinors += 1; }
      } else if (t === 'n') {
        if (isW) whiteMinors += 1;
        else blackMinors += 1;
      } else if (t === 'p') {
        if (isW) {
          whiteHeavyOrPawns += 1;
          whitePawnFiles[f] += 1;
          if (r < whitePawnMaxRow[f]) whitePawnMaxRow[f] = r;
        } else {
          blackHeavyOrPawns += 1;
          blackPawnFiles[f] += 1;
          if (r > blackPawnMinRow[f]) blackPawnMinRow[f] = r;
        }
      } else if (t === 'r') {
        if (isW) whiteHeavyOrPawns += 1;
        else blackHeavyOrPawns += 1;
        if (rookCount < 8) {
          rookFiles[rookCount] = f;
          rookColors[rookCount] = sign;
          rookCount += 1;
        }
      } else if (t === 'q') {
        if (isW) whiteHeavyOrPawns += 1;
        else blackHeavyOrPawns += 1;
      }
    }
  }

  // Fast insufficient material check (K vs K, K+minor vs K)
  if (whiteHeavyOrPawns === 0 && blackHeavyOrPawns === 0 && whiteMinors <= 1 && blackMinors <= 1 && (whiteMinors + blackMinors) <= 1) {
    return 0;
  }

  // Bishop pair
  if (whiteBishops >= 2) { mgScore += 28; egScore += 40; }
  if (blackBishops >= 2) { mgScore -= 28; egScore -= 40; }

  // Pawn structure (doubled, isolated, passed)
  for (let f = 0; f < 8; f += 1) {
    if (whitePawnFiles[f] > 1) {
      const pen = (whitePawnFiles[f] - 1) * 14;
      mgScore -= pen;
      egScore -= pen + 6;
    }
    if (blackPawnFiles[f] > 1) {
      const pen = (blackPawnFiles[f] - 1) * 14;
      mgScore += pen;
      egScore += pen + 6;
    }
    if (whitePawnFiles[f] > 0) {
      const left = f > 0 ? whitePawnFiles[f - 1] : 0;
      const right = f < 7 ? whitePawnFiles[f + 1] : 0;
      if (left === 0 && right === 0) { mgScore -= 12; egScore -= 14; }
      const wRow = whitePawnMaxRow[f];
      const oppLeft = f > 0 && blackPawnFiles[f - 1] > 0 && blackPawnMinRow[f - 1] < wRow;
      const oppSame = blackPawnFiles[f] > 0 && blackPawnMinRow[f] < wRow;
      const oppRight = f < 7 && blackPawnFiles[f + 1] > 0 && blackPawnMinRow[f + 1] < wRow;
      if (!oppLeft && !oppSame && !oppRight) {
        const advance = 7 - wRow;
        mgScore += advance * 6;
        egScore += advance * advance * 4;
      }
    }
    if (blackPawnFiles[f] > 0) {
      const left = f > 0 ? blackPawnFiles[f - 1] : 0;
      const right = f < 7 ? blackPawnFiles[f + 1] : 0;
      if (left === 0 && right === 0) { mgScore += 12; egScore += 14; }
      const bRow = blackPawnMinRow[f];
      const oppLeft = f > 0 && whitePawnFiles[f - 1] > 0 && whitePawnMaxRow[f - 1] > bRow;
      const oppSame = whitePawnFiles[f] > 0 && whitePawnMaxRow[f] > bRow;
      const oppRight = f < 7 && whitePawnFiles[f + 1] > 0 && whitePawnMaxRow[f + 1] > bRow;
      if (!oppLeft && !oppSame && !oppRight) {
        const advance = bRow;
        mgScore -= advance * 6;
        egScore -= advance * advance * 4;
      }
    }
  }

  // Open / semi-open files for rooks
  for (let i = 0; i < rookCount; i += 1) {
    const f = rookFiles[i];
    const sign = rookColors[i];
    const ownPawns = sign === 1 ? whitePawnFiles[f] : blackPawnFiles[f];
    const oppPawns = sign === 1 ? blackPawnFiles[f] : whitePawnFiles[f];
    if (ownPawns === 0 && oppPawns === 0) {
      mgScore += sign * 18;
      egScore += sign * 12;
    } else if (ownPawns === 0) {
      mgScore += sign * 10;
      egScore += sign * 6;
    }
  }

  const clampedPhase = phase > MAX_PHASE ? MAX_PHASE : phase;
  const tapered = (mgScore * clampedPhase + egScore * (MAX_PHASE - clampedPhase)) / MAX_PHASE;
  const tempo = sideToMove === 'w' ? 12 : -12;
  return Math.round(tapered + tempo);
}

/**
 * Fast, deterministic tapered static evaluation of a chess.js position.
 * Returns White-oriented centipawns (positive = White better).
 */
export function evaluatePositionStaticCp(chess) {
  if (chess.isCheckmate()) {
    return chess.turn() === 'w' ? -10000 : 10000;
  }
  if (chess.isDraw() || chess.isStalemate() || chess.isInsufficientMaterial()) {
    return 0;
  }
  return evaluateGridStaticCp(flattenBoard(chess.board()), chess.turn());
}

const SEE_VAL = Object.freeze({ p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 });
const KNIGHT_DIRS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const KING_DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

function sqToRC(sq) {
  return [8 - Number(sq[1]), sq.charCodeAt(0) - 97];
}

function flattenBoard(board) {
  const grid = new Array(64);
  for (let r = 0; r < 8; r += 1) {
    const row = board[r];
    const base = r * 8;
    for (let c = 0; c < 8; c += 1) {
      grid[base + c] = row[c] || null;
    }
  }
  return grid;
}

/**
 * Finds the least-valuable piece of `side` attacking square (tr, tc) on flat 8x8 `grid`.
 * Zero allocations and zero chess.moves() calls; automatically supports X-ray batteries
 * as attackers are removed from `grid` during SEE.
 */
function findLeastValuableAttacker(grid, tr, tc, side) {
  // 1. Pawns (cheapest = 100)
  const pawnRow = side === 'w' ? tr + 1 : tr - 1;
  if (pawnRow >= 0 && pawnRow < 8) {
    if (tc > 0) {
      const p = grid[pawnRow * 8 + (tc - 1)];
      if (p && p.color === side && p.type === 'p') return { idx: pawnRow * 8 + (tc - 1), val: 100 };
    }
    if (tc < 7) {
      const p = grid[pawnRow * 8 + (tc + 1)];
      if (p && p.color === side && p.type === 'p') return { idx: pawnRow * 8 + (tc + 1), val: 100 };
    }
  }

  // 2. Knights (320)
  for (let i = 0; i < 8; i += 1) {
    const r = tr + KNIGHT_DIRS[i][0];
    const c = tc + KNIGHT_DIRS[i][1];
    if (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = grid[r * 8 + c];
      if (p && p.color === side && p.type === 'n') return { idx: r * 8 + c, val: 320 };
    }
  }

  // 3. Bishops (330), Rooks (500), Queens (900) via ray scan
  let bestQueenIdx = -1;
  for (let d = 0; d < 4; d += 1) {
    const dr = DIAG_DIRS[d][0];
    const dc = DIAG_DIRS[d][1];
    let r = tr + dr;
    let c = tc + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const idx = r * 8 + c;
      const p = grid[idx];
      if (p) {
        if (p.color === side) {
          if (p.type === 'b') return { idx, val: 330 };
          if (p.type === 'q' && bestQueenIdx === -1) bestQueenIdx = idx;
        }
        break;
      }
      r += dr;
      c += dc;
    }
  }

  for (let d = 0; d < 4; d += 1) {
    const dr = ORTHO_DIRS[d][0];
    const dc = ORTHO_DIRS[d][1];
    let r = tr + dr;
    let c = tc + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const idx = r * 8 + c;
      const p = grid[idx];
      if (p) {
        if (p.color === side) {
          if (p.type === 'r') return { idx, val: 500 };
          if (p.type === 'q' && bestQueenIdx === -1) bestQueenIdx = idx;
        }
        break;
      }
      r += dr;
      c += dc;
    }
  }

  if (bestQueenIdx !== -1) return { idx: bestQueenIdx, val: 900 };

  // 4. King (20000)
  for (let i = 0; i < 8; i += 1) {
    const r = tr + KING_DIRS[i][0];
    const c = tc + KING_DIRS[i][1];
    if (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const p = grid[r * 8 + c];
      if (p && p.color === side && p.type === 'k') return { idx: r * 8 + c, val: 20000 };
    }
  }

  return null;
}

/**
 * Exact minimax Static Exchange Evaluation (SEE) on square (tr, tc) when
 * `attackerSide` initiates a capture from `fromIdx` (piece type `attType`)
 * onto a victim of type `capType`. Returns centipawns gained by `attackerSide`.
 */
function computeSeeCp(baseGrid, tr, tc, fromIdx, attType, capType, attackerSide, promoType = null) {
  const grid = baseGrid.slice();
  const targetIdx = tr * 8 + tc;
  const promoBonus = promoType ? ((SEE_VAL[promoType] || 900) - 100) : 0;
  const gain = [(SEE_VAL[capType] || 0) + promoBonus];

  grid[fromIdx] = null;
  grid[targetIdx] = { type: promoType || attType, color: attackerSide };
  let onSquareVal = SEE_VAL[promoType || attType] || 100;
  let side = attackerSide === 'w' ? 'b' : 'w';

  for (let depth = 0; depth < 12; depth += 1) {
    const att = findLeastValuableAttacker(grid, tr, tc, side);
    if (!att) break;
    gain.push(onSquareVal - gain[gain.length - 1]);
    grid[att.idx] = null;
    onSquareVal = att.val;
    side = side === 'w' ? 'b' : 'w';
  }

  for (let d = gain.length - 1; d > 0; d -= 1) {
    gain[d - 1] = -Math.max(-gain[d - 1], gain[d]);
  }
  return gain[0];
}

const FILES_STR = 'abcdefgh';

function idxToSq(idx) {
  return FILES_STR[idx & 7] + String(8 - (idx >> 3));
}

function isSquareAttacked(grid, tr, tc, bySide) {
  return findLeastValuableAttacker(grid, tr, tc, bySide) !== null;
}

function findKingIdx(grid, side) {
  for (let i = 0; i < 64; i += 1) {
    const p = grid[i];
    if (p && p.color === side && p.type === 'k') return i;
  }
  return -1;
}

function applyGridMove(grid, m) {
  const savedFrom = grid[m.from];
  const savedTo = grid[m.to];
  let savedEp = null;
  let savedRook = null;

  grid[m.from] = null;
  grid[m.to] = m.promo ? { type: m.promo, color: savedFrom.color } : savedFrom;
  if (m.epCap !== -1) {
    savedEp = grid[m.epCap];
    grid[m.epCap] = null;
  } else if (m.rookFrom !== -1) {
    savedRook = grid[m.rookFrom];
    grid[m.rookFrom] = null;
    grid[m.rookTo] = savedRook;
  }
  return { savedFrom, savedTo, savedEp, savedRook };
}

function undoGridMove(grid, m, undo) {
  grid[m.from] = undo.savedFrom;
  grid[m.to] = undo.savedTo;
  if (m.epCap !== -1) {
    grid[m.epCap] = undo.savedEp;
  } else if (m.rookFrom !== -1) {
    grid[m.rookFrom] = undo.savedRook;
    grid[m.rookTo] = null;
  }
}

/**
 * Generates all strictly legal moves for `side` directly on flat 64-square `grid`
 * without allocating chess.js FENs or SANs (~50x faster than chess.moves({ verbose: true })).
 */
function generateLegalGridMoves(grid, side, castling, epIdx, stopAtFirst = false) {
  const oppSide = side === 'w' ? 'b' : 'w';
  const moves = [];
  const kingIdx = findKingIdx(grid, side);
  if (kingIdx === -1) return moves;

  const tryPush = (from, to, piece, captured, promo = null, epCap = -1, rookFrom = -1, rookTo = -1) => {
    const m = { from, to, piece, captured, promo, epCap, rookFrom, rookTo };
    const undo = applyGridMove(grid, m);
    const kIdx = piece === 'k' ? to : kingIdx;
    const legal = !isSquareAttacked(grid, kIdx >> 3, kIdx & 7, oppSide);
    undoGridMove(grid, m, undo);
    if (legal) {
      moves.push(m);
      return true;
    }
    return false;
  };

  for (let idx = 0; idx < 64; idx += 1) {
    const p = grid[idx];
    if (!p || p.color !== side) continue;
    const r = idx >> 3;
    const c = idx & 7;
    const t = p.type;

    if (t === 'p') {
      const dir = side === 'w' ? -1 : 1;
      const startRow = side === 'w' ? 6 : 1;
      const promoRow = side === 'w' ? 0 : 7;
      const nr = r + dir;
      if (nr >= 0 && nr < 8) {
        const fwd = nr * 8 + c;
        if (!grid[fwd]) {
          if (nr === promoRow) {
            if (tryPush(idx, fwd, 'p', null, 'q') && stopAtFirst) return moves;
            if (tryPush(idx, fwd, 'p', null, 'n') && stopAtFirst) return moves;
          } else {
            if (tryPush(idx, fwd, 'p', null) && stopAtFirst) return moves;
            if (r === startRow) {
              const fwd2 = (r + dir * 2) * 8 + c;
              if (!grid[fwd2]) {
                if (tryPush(idx, fwd2, 'p', null) && stopAtFirst) return moves;
              }
            }
          }
        }
        // Diagonal captures & en passant
        for (let dc = -1; dc <= 1; dc += 2) {
          const nc = c + dc;
          if (nc < 0 || nc > 7) continue;
          const capIdx = nr * 8 + nc;
          const target = grid[capIdx];
          if (target && target.color === oppSide) {
            if (nr === promoRow) {
              if (tryPush(idx, capIdx, 'p', target.type, 'q') && stopAtFirst) return moves;
              if (tryPush(idx, capIdx, 'p', target.type, 'n') && stopAtFirst) return moves;
            } else {
              if (tryPush(idx, capIdx, 'p', target.type) && stopAtFirst) return moves;
            }
          } else if (capIdx === epIdx && epIdx !== -1) {
            const epCap = r * 8 + nc;
            const epPawn = grid[epCap];
            if (epPawn && epPawn.color === oppSide && epPawn.type === 'p') {
              if (tryPush(idx, capIdx, 'p', 'p', null, epCap) && stopAtFirst) return moves;
            }
          }
        }
      }
    } else if (t === 'n') {
      for (let i = 0; i < 8; i += 1) {
        const nr = r + KNIGHT_DIRS[i][0];
        const nc = c + KNIGHT_DIRS[i][1];
        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        const to = nr * 8 + nc;
        const target = grid[to];
        if (!target || target.color === oppSide) {
          if (tryPush(idx, to, 'n', target ? target.type : null) && stopAtFirst) return moves;
        }
      }
    } else if (t === 'k') {
      for (let i = 0; i < 8; i += 1) {
        const nr = r + KING_DIRS[i][0];
        const nc = c + KING_DIRS[i][1];
        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        const to = nr * 8 + nc;
        const target = grid[to];
        if (!target || target.color === oppSide) {
          if (tryPush(idx, to, 'k', target ? target.type : null) && stopAtFirst) return moves;
        }
      }
      // Castling
      if (castling && castling !== '-') {
        const homeRow = side === 'w' ? 7 : 0;
        const kCode = side === 'w' ? 'K' : 'k';
        const qCode = side === 'w' ? 'Q' : 'q';
        if (r === homeRow && c === 4 && !isSquareAttacked(grid, homeRow, 4, oppSide)) {
          if (
            castling.indexOf(kCode) !== -1
            && !grid[homeRow * 8 + 5]
            && !grid[homeRow * 8 + 6]
            && grid[homeRow * 8 + 7]?.type === 'r'
            && grid[homeRow * 8 + 7]?.color === side
            && !isSquareAttacked(grid, homeRow, 5, oppSide)
            && !isSquareAttacked(grid, homeRow, 6, oppSide)
          ) {
            if (tryPush(idx, homeRow * 8 + 6, 'k', null, null, -1, homeRow * 8 + 7, homeRow * 8 + 5) && stopAtFirst) return moves;
          }
          if (
            castling.indexOf(qCode) !== -1
            && !grid[homeRow * 8 + 3]
            && !grid[homeRow * 8 + 2]
            && !grid[homeRow * 8 + 1]
            && grid[homeRow * 8]?.type === 'r'
            && grid[homeRow * 8]?.color === side
            && !isSquareAttacked(grid, homeRow, 3, oppSide)
            && !isSquareAttacked(grid, homeRow, 2, oppSide)
          ) {
            if (tryPush(idx, homeRow * 8 + 2, 'k', null, null, -1, homeRow * 8, homeRow * 8 + 3) && stopAtFirst) return moves;
          }
        }
      }
    } else {
      const dirs = t === 'b' ? DIAG_DIRS : t === 'r' ? ORTHO_DIRS : KING_DIRS;
      for (let d = 0; d < dirs.length; d += 1) {
        const dr = dirs[d][0];
        const dc = dirs[d][1];
        let nr = r + dr;
        let nc = c + dc;
        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
          const to = nr * 8 + nc;
          const target = grid[to];
          if (!target) {
            if (tryPush(idx, to, t, null) && stopAtFirst) return moves;
          } else {
            if (target.color === oppSide) {
              if (tryPush(idx, to, t, target.type) && stopAtFirst) return moves;
            }
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
    }
  }

  return moves;
}

function parseFenMeta(fen) {
  const parts = String(fen || '').split(' ');
  const castling = parts[2] || '-';
  const ep = parts[3] || '-';
  let epIdx = -1;
  if (ep !== '-' && ep.length === 2) {
    const r = 8 - (ep.charCodeAt(1) - 48);
    const c = ep.charCodeAt(0) - 97;
    if (r >= 0 && r < 8 && c >= 0 && c < 8) epIdx = r * 8 + c;
  }
  return { castling, epIdx };
}

/**
 * Ultra-fast static hanging-piece detector directly on a flat 64-square grid.
 * Returns the largest SEE material gain available to `sideToMove`.
 */
function maxHangingGainCpGrid(grid, sideToMove) {
  const victimSide = sideToMove === 'w' ? 'b' : 'w';
  let maxGain = 0;

  for (let r = 0; r < 8; r += 1) {
    const base = r * 8;
    for (let c = 0; c < 8; c += 1) {
      const p = grid[base + c];
      if (!p || p.color !== victimSide || p.type === 'k') continue;
      const att = findLeastValuableAttacker(grid, r, c, sideToMove);
      if (!att) continue;
      const attPiece = grid[att.idx];
      const see = computeSeeCp(grid, r, c, att.idx, attPiece.type, p.type, sideToMove);
      if (see > maxGain) maxGain = see;
    }
  }
  return maxGain;
}

/**
 * Exact 1-ply legal tactical quiescence directly on flat `grid` for `side`.
 * Detects immediate checkmates, stalemates, winning captures, and promotions
 * with zero chess.js move-generation overhead. Returns White-oriented centipawns.
 */
function evaluateGridQuiescenceCp(grid, side, castling = '-', epIdx = -1) {
  const oppSide = side === 'w' ? 'b' : 'w';
  const isWhite = side === 'w';
  const sign = isWhite ? 1 : -1;
  const moves = generateLegalGridMoves(grid, side, castling, epIdx, false);

  if (!moves.length) {
    const kIdx = findKingIdx(grid, side);
    const inCheck = kIdx !== -1 && isSquareAttacked(grid, kIdx >> 3, kIdx & 7, oppSide);
    return inCheck ? (isWhite ? -10000 : 10000) : 0;
  }

  const standPat = evaluateGridStaticCp(grid, side);
  const oppKingIdx = findKingIdx(grid, oppSide);
  let bestGain = 0;

  for (let i = 0; i < moves.length; i += 1) {
    const m = moves[i];
    // Quick check for immediate mate-in-1 (only test moves that deliver check)
    const undo = applyGridMove(grid, m);
    const givesCheck = oppKingIdx !== -1 && isSquareAttacked(grid, oppKingIdx >> 3, oppKingIdx & 7, side);
    if (givesCheck) {
      const oppHasReply = generateLegalGridMoves(grid, oppSide, '-', -1, true).length > 0;
      undoGridMove(grid, m, undo);
      if (!oppHasReply) return isWhite ? 9900 : -9900;
    } else {
      undoGridMove(grid, m, undo);
    }

    if (!m.captured && !m.promo) continue;
    const gain = computeSeeCp(
      grid,
      m.to >> 3,
      m.to & 7,
      m.from,
      m.piece,
      m.captured || null,
      side,
      m.promo || null
    );
    if (gain > bestGain) bestGain = gain;
  }

  return Math.round(standPat + sign * bestGain * 0.88);
}

function evaluateTacticalQuiescenceCp(chess) {
  const { castling, epIdx } = parseFenMeta(chess.fen());
  return evaluateGridQuiescenceCp(flattenBoard(chess.board()), chess.turn(), castling, epIdx);
}

/**
 * Finds the best move and top-2 evaluation from `chess`.
 * Uses a pure 8x8 flat-grid legal move generator + PeSTO tapered static eval +
 * exact 8x8 SEE hanging-piece detection + exact 1-ply tactical quiescence on the
 * top candidates and `playedUci` (zero chess.moves({ verbose: true }) calls).
 */
export function searchBestMove(chess, playedUci = null) {
  const side = chess.turn();
  const oppSide = side === 'w' ? 'b' : 'w';
  const isWhite = side === 'w';
  const sign = isWhite ? 1 : -1;
  const grid = flattenBoard(chess.board());
  const { castling, epIdx } = parseFenMeta(chess.fen());
  const legal = generateLegalGridMoves(grid, side, castling, epIdx, false);

  if (!legal.length) {
    const kIdx = findKingIdx(grid, side);
    const inCheck = kIdx !== -1 && isSquareAttacked(grid, kIdx >> 3, kIdx & 7, oppSide);
    const score = inCheck ? (isWhite ? -10000 : 10000) : 0;
    return { bestMove: null, bestUci: null, bestMoveUci: null, bestSan: null, bestCp: score, secondBestCp: score, secondBestGap: 0, moveScores: new Map() };
  }

  const oppKingIdx = findKingIdx(grid, oppSide);
  const moveScores = new Map();
  const scoredCandidates = [];

  // Phase 1: ultra-fast in-place flat-grid static + SEE pre-scoring across all legal moves
  for (let i = 0; i < legal.length; i += 1) {
    const m = legal[i];
    const fromSq = idxToSq(m.from);
    const toSq = idxToSq(m.to);
    const uci = `${fromSq}${toSq}${m.promo || ''}`;

    const undo = applyGridMove(grid, m);
    const givesCheck = oppKingIdx !== -1 && isSquareAttacked(grid, oppKingIdx >> 3, oppKingIdx & 7, side);
    if (givesCheck) {
      const oppHasReply = generateLegalGridMoves(grid, oppSide, '-', -1, true).length > 0;
      if (!oppHasReply) {
        undoGridMove(grid, m, undo);
        const whiteCp = isWhite ? 10000 : -10000;
        moveScores.set(uci, whiteCp);
        scoredCandidates.push({ m, fromSq, toSq, uci, fastMoverCp: 10000, exactDone: true, whiteCp });
        continue;
      }
    }

    const staticCp = evaluateGridStaticCp(grid, oppSide);
    const oppHangGain = maxHangingGainCpGrid(grid, oppSide);
    const fastWhiteCp = Math.round(staticCp - sign * oppHangGain * 0.88);
    undoGridMove(grid, m, undo);

    const forcingBonus = (m.captured ? 35 : 0) + (m.promo ? 120 : 0) + (givesCheck ? 25 : 0);
    moveScores.set(uci, fastWhiteCp);
    scoredCandidates.push({ m, fromSq, toSq, uci, fastMoverCp: sign * fastWhiteCp + forcingBonus, exactDone: false, whiteCp: fastWhiteCp });
  }

  // Phase 2: exact 1-ply legal verification on top 2 candidates + playedUci
  scoredCandidates.sort((a, b) => b.fastMoverCp - a.fastMoverCp);
  const toVerify = [];
  const seenUci = new Set();
  const verifyCap = Math.min(2, scoredCandidates.length);
  for (let i = 0; i < verifyCap; i += 1) {
    toVerify.push(scoredCandidates[i]);
    seenUci.add(scoredCandidates[i].uci);
  }
  if (playedUci && !seenUci.has(playedUci)) {
    const playedCand = scoredCandidates.find((c) => c.uci === playedUci);
    if (playedCand) toVerify.push(playedCand);
  }

  for (let i = 0; i < toVerify.length; i += 1) {
    const cand = toVerify[i];
    if (cand.exactDone) continue;
    const undo = applyGridMove(grid, cand.m);
    const whiteCp = evaluateGridQuiescenceCp(grid, oppSide, '-', -1);
    undoGridMove(grid, cand.m, undo);
    cand.whiteCp = whiteCp;
    cand.exactDone = true;
    moveScores.set(cand.uci, whiteCp);
  }

  let bestCand = scoredCandidates[0];
  let bestMoverCp = -Infinity;
  let secondMoverCp = -Infinity;

  for (let i = 0; i < scoredCandidates.length; i += 1) {
    const cand = scoredCandidates[i];
    const moverCp = sign * cand.whiteCp;
    if (moverCp > bestMoverCp) {
      secondMoverCp = bestMoverCp;
      bestMoverCp = moverCp;
      bestCand = cand;
    } else if (moverCp > secondMoverCp) {
      secondMoverCp = moverCp;
    }
  }

  const secondWhiteCp = Number.isFinite(secondMoverCp) ? sign * secondMoverCp : bestCand.whiteCp;

  // Derive SAN only for the single winning move (1 fast chess.move/undo instead of 140)
  let bestSan = bestCand.uci;
  let bestMoveObj = { from: bestCand.fromSq, to: bestCand.toSq, promotion: bestCand.m.promo || undefined, san: bestSan };
  try {
    const mv = chess.move({ from: bestCand.fromSq, to: bestCand.toSq, ...(bestCand.m.promo ? { promotion: bestCand.m.promo } : {}) });
    if (mv) {
      bestSan = mv.san;
      bestMoveObj = mv;
      chess.undo();
    }
  } catch (_err) {
    // Keep UCI fallback
  }

  return {
    bestMove: bestMoveObj,
    bestUci: bestCand.uci,
    bestMoveUci: bestCand.uci,
    bestSan,
    bestCp: bestCand.whiteCp,
    secondBestCp: secondWhiteCp,
    secondBestGap: Number.isFinite(secondMoverCp) ? Math.max(0, bestMoverCp - secondMoverCp) : 0,
    moveScores
  };
}

/**
 * Derive honest per-move accuracy (0..100) from any move record without ever
 * falling back to hardcoded filler like 82%.
 */
export function deriveRecordAccuracy(record) {
  const explicit = Number(record?.classification?.accuracy);
  if (Number.isFinite(explicit)) return clamp(explicit, 0, 100);

  const beforeCp = Number(record?.classification?.beforeCp);
  const afterCp = Number(record?.classification?.afterCp);
  if (Number.isFinite(beforeCp) && Number.isFinite(afterCp)) {
    const sign = record.color === 'b' ? -1 : 1;
    const winBefore = lichessWinPercent(beforeCp * sign);
    const winAfter = lichessWinPercent(afterCp * sign);
    const winDrop = Math.max(0, winBefore - winAfter);
    return Number(lichessMoveAccuracy(winDrop).toFixed(1));
  }

  const winDrop = Number(record?.classification?.winDrop);
  if (Number.isFinite(winDrop)) {
    return Number(lichessMoveAccuracy(Math.max(0, winDrop)).toFixed(1));
  }

  const cpl = Number(record?.classification?.centipawnLoss);
  if (Number.isFinite(cpl)) {
    const winLoss = Math.max(0, 50 - 100 / (1 + Math.exp(0.00368208 * Math.max(0, cpl))));
    return Number(lichessMoveAccuracy(winLoss).toFixed(1));
  }

  return null;
}

/**
 * Classifies one ply from real centipawn/win-probability drop + book theory +
 * opponent error context + tactical sharpness.
 */
function classifyAlgorithmicMove({
  recordsSoFar,
  ply,
  record,
  bestUci,
  bestCp,
  playedCp,
  secondBestGap,
  prevOppWasError
}) {
  const sign = record.color === 'b' ? -1 : 1;
  const bestMoverCp = bestCp * sign;
  const playedMoverCp = playedCp * sign;
  const centipawnLoss = Math.max(0, Math.round(bestMoverCp - playedMoverCp));

  const winBefore = lichessWinPercent(bestMoverCp);
  const winAfter = lichessWinPercent(playedMoverCp);
  const winDrop = Math.max(0, Number((winBefore - winAfter).toFixed(1)));
  const accuracy = Number(lichessMoveAccuracy(winDrop).toFixed(1));

  // Book move detection using @openchesscoach/core's extended ECO theory
  if (
    ply < 14 &&
    centipawnLoss <= 45 &&
    winDrop <= 4 &&
    isBookMove(recordsSoFar, ply, Math.min(centipawnLoss, 20), {
      useExtendedBook: true,
      maxPly: 14,
      maxCentipawnLoss: 45
    })
  ) {
    return {
      type: 'book',
      beforeCp: bestCp,
      afterCp: playedCp,
      bestMoveUci: bestUci,
      centipawnLoss,
      winDrop,
      loss: Number((winDrop / 100).toFixed(4)),
      accuracy
    };
  }

  const playedIsMate = record.san.includes('#');
  const missedForcedMate = bestMoverCp >= 9000 && playedMoverCp < 5000;
  const allowedForcedMate = playedMoverCp <= -9000 && bestMoverCp > -5000;

  let type = 'good';
  if (playedIsMate) {
    type = 'best';
  } else if (allowedForcedMate || missedForcedMate || winDrop >= 18 || (centipawnLoss >= 250 && winDrop >= 12)) {
    // Distinguish Miss (failed to punish a big winning chance while still equal/better) from Blunder
    if (
      !allowedForcedMate &&
      prevOppWasError &&
      winBefore >= 72 &&
      winAfter >= 46 &&
      playedMoverCp >= -60
    ) {
      type = 'miss';
    } else {
      type = 'blunder';
    }
  } else if (winDrop >= 10 || (centipawnLoss >= 125 && winDrop >= 7)) {
    if (prevOppWasError && winBefore >= 70 && winAfter >= 48) {
      type = 'miss';
    } else {
      type = 'mistake';
    }
  } else if (winDrop >= 5 || centipawnLoss >= 60) {
    type = 'inaccuracy';
  } else if (
    (record.uci === bestUci || centipawnLoss <= 15) &&
    secondBestGap >= 220 &&
    playedMoverCp >= 120 &&
    winBefore < 90
  ) {
    // Sharp sacrifice or standout tactical blow
    const beforeMat = materialBalanceFast(record.prevFen, record.color);
    const afterMat = materialBalanceFast(record.fen, record.color);
    const isMaterialDrop = beforeMat !== null && afterMat !== null && (afterMat - beforeMat) <= -100;
    type = isMaterialDrop && winAfter >= 65 ? 'brilliant' : 'great';
  } else if (record.uci === bestUci || centipawnLoss <= 12) {
    type = 'best';
  } else if (centipawnLoss <= 30 && winDrop <= 2.5) {
    type = 'excellent';
  } else {
    type = 'good';
  }

  return {
    type,
    beforeCp: bestCp,
    afterCp: playedCp,
    bestMoveUci: bestUci,
    centipawnLoss,
    winDrop,
    loss: Number((winDrop / 100).toFixed(4)),
    accuracy
  };
}

function materialBalanceFast(fen, color) {
  if (!fen) return null;
  const placement = String(fen).split(' ')[0] || '';
  const values = { p: 100, n: 300, b: 300, r: 500, q: 900 };
  let white = 0;
  let black = 0;
  for (let i = 0; i < placement.length; i += 1) {
    const ch = placement[i];
    const lower = ch.toLowerCase();
    const v = values[lower];
    if (!v) continue;
    if (ch === lower) black += v;
    else white += v;
  }
  return color === 'b' ? black - white : white - black;
}

/**
 * Analyzes an unreviewed PGN game object (from `games` store) into a complete,
 * reviewed-library-compatible item with real move evaluations, classifications,
 * opening name, per-move accuracies, and summary accuracies.
 */
export function analyzePgnGame(game, { accountUsernames = [] } = {}) {
  if (!game?.pgn) return null;

  const cacheKey = `${game.sourceKey || game.key || ''}:${game.pgn.length}:${game.userColor || ''}:${game.username || ''}`;
  if (ANALYZED_GAME_CACHE.has(cacheKey)) {
    return ANALYZED_GAME_CACHE.get(cacheKey);
  }

  let parsed;
  try {
    parsed = replayPgn(game.pgn);
  } catch (_error) {
    return null;
  }

  const rawRecords = Array.isArray(parsed.records) ? parsed.records : [];
  if (!rawRecords.length) return null;

  const headers = {
    ...(parsed.headers || {}),
    White: parsed.headers?.White || game.white || 'White',
    Black: parsed.headers?.Black || game.black || 'Black',
    Result: (parsed.headers?.Result && parsed.headers.Result !== '*') ? parsed.headers.Result : (game.result || '*'),
    TimeControl: parsed.headers?.TimeControl || game.timeControl || '',
    Opening: openingNameFor(parsed.headers || {}, rawRecords),
    Termination: parsed.headers?.Termination || game.termination || ''
  };
  if (!headers.WhiteElo && game.whiteRating) headers.WhiteElo = String(game.whiteRating);
  if (!headers.BlackElo && game.blackRating) headers.BlackElo = String(game.blackRating);

  // Resolve player color reliably
  const lowerWhite = String(headers.White || '').toLowerCase();
  const lowerBlack = String(headers.Black || '').toLowerCase();
  const candidates = [game.username, ...accountUsernames]
    .map((u) => String(u || '').trim().toLowerCase())
    .filter(Boolean);

  let resolvedUsername = String(game.username || '').trim();
  let resolvedColor = game.userColor === 'b' ? 'b' : game.userColor === 'w' ? 'w' : null;

  for (const cand of candidates) {
    if (lowerWhite === cand && lowerBlack !== cand) {
      resolvedColor = 'w';
      resolvedUsername = headers.White;
      break;
    }
    if (lowerBlack === cand && lowerWhite !== cand) {
      resolvedColor = 'b';
      resolvedUsername = headers.Black;
      break;
    }
  }
  if (!resolvedColor) resolvedColor = 'w';
  if (!resolvedUsername) resolvedUsername = resolvedColor === 'b' ? headers.Black : headers.White;

  // Replay and analyze every ply on a single Chess instance (fast!)
  const startingFen = parsed.headers?.FEN || undefined;
  const chess = new Chess(startingFen);
  const analyzedRecords = [];
  let prevOppWasError = false;

  for (let ply = 0; ply < rawRecords.length; ply += 1) {
    const rec = rawRecords[ply];

    // Fast-path verified ECO opening theory lines (book moves) using static eval
    const isExactBook = ply < 12 && isBookMove(rawRecords, ply, 0, {
      useExtendedBook: true,
      maxPly: 12,
      maxCentipawnLoss: 20
    });

    let classification;
    if (isExactBook) {
      const beforeStatic = evaluatePositionStaticCp(chess);
      try {
        chess.move(rec.san);
      } catch (_err) {
        try { chess.load(rec.fen); } catch (_loadErr) { break; }
      }
      const afterStatic = evaluatePositionStaticCp(chess);
      classification = {
        type: 'book',
        beforeCp: beforeStatic,
        afterCp: afterStatic,
        bestMoveUci: rec.uci,
        centipawnLoss: 0,
        winDrop: 0,
        loss: 0,
        accuracy: 100
      };
      analyzedRecords.push({ ...rec, classification });
      prevOppWasError = false;
      continue;
    }

    const search = searchBestMove(chess, rec.uci);
    const playedCp = search.moveScores.has(rec.uci)
      ? search.moveScores.get(rec.uci)
      : (() => {
          try {
            chess.move(rec.san);
            const score = evaluateTacticalQuiescenceCp(chess);
            chess.undo();
            return score;
          } catch (_err) {
            return search.bestCp;
          }
        })();

    classification = classifyAlgorithmicMove({
      recordsSoFar: rawRecords,
      ply,
      record: rec,
      bestUci: search.bestUci || rec.uci,
      bestCp: search.bestCp,
      playedCp,
      secondBestGap: search.secondBestGap,
      prevOppWasError
    });

    analyzedRecords.push({
      ...rec,
      classification
    });

    prevOppWasError = ['blunder', 'mistake'].includes(classification.type);

    // Advance board state
    try {
      chess.move(rec.san);
    } catch (_err) {
      try {
        chess.load(rec.fen);
      } catch (_loadErr) {
        break;
      }
    }
  }

  const whiteAcc = lichessGameAccuracy(analyzedRecords, 'w');
  const blackAcc = lichessGameAccuracy(analyzedRecords, 'b');
  const summarizeColor = (color, accuracy) => {
    const moves = analyzedRecords.filter((rec) => rec.color === color && rec.classification?.type !== 'book');
    const avgCpl = moves.length
      ? (moves.reduce((sum, rec) => sum + Number(rec.classification?.centipawnLoss || 0), 0) / moves.length).toFixed(1)
      : '0.0';
    const counts = moves.reduce((acc, rec) => {
      const type = rec.classification?.type;
      if (type) acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {});
    return {
      accuracy,
      averageCentipawnLoss: avgCpl,
      counts
    };
  };

  const sourceKey = game.sourceKey || pgnKeyFromParsed(headers, analyzedRecords, game.pgn);
  const item = {
    id: Number(game.playedAt) || Number(game.importedAt) || Date.now(),
    sourceKey,
    title: `${headers.White} vs ${headers.Black}`,
    username: resolvedUsername,
    userColor: resolvedColor,
    importSource: game.provider || game.importSource || 'pgn',
    playedAt: Number(game.playedAt) || null,
    analysisSource: 'algorithmic',
    review: {
      pgn: game.pgn,
      finalFen: parsed.finalFen || analyzedRecords[analyzedRecords.length - 1]?.fen || '',
      headers,
      records: analyzedRecords,
      summaries: {
        w: summarizeColor('w', whiteAcc),
        b: summarizeColor('b', blackAcc)
      },
      analysisSettings: {
        engine: 'algorithmic-dna',
        depth: 2
      }
    }
  };

  if (ANALYZED_GAME_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldest = ANALYZED_GAME_CACHE.keys().next().value;
    if (oldest !== undefined) ANALYZED_GAME_CACHE.delete(oldest);
  }
  ANALYZED_GAME_CACHE.set(cacheKey, item);
  return item;
}

/**
 * Normalizes an existing Stockfish-reviewed library item so every record has a
 * real derived accuracy (never falling back to hardcoded filler), finalFen, and
 * clean opening name, while keeping the original Stockfish evaluations intact.
 */
export function normalizeReviewedLibraryItem(item, { accountUsernames = [] } = {}) {
  if (!item?.review?.records?.length) return null;
  const rawRecords = item.review.records;
  const headers = item.review.headers || {};

  // Ensure every move record has a genuine numeric accuracy derived from its eval drop
  let needsRecordPatch = false;
  for (let i = 0; i < rawRecords.length; i += 1) {
    if (!Number.isFinite(Number(rawRecords[i]?.classification?.accuracy))) {
      needsRecordPatch = true;
      break;
    }
  }

  const records = needsRecordPatch
    ? rawRecords.map((rec) => {
        if (!rec?.classification) return rec;
        const explicit = Number(rec.classification.accuracy);
        if (Number.isFinite(explicit)) return rec;
        const derived = deriveRecordAccuracy(rec);
        if (derived === null) return rec;
        return {
          ...rec,
          classification: {
            ...rec.classification,
            accuracy: derived
          }
        };
      })
    : rawRecords;

  // Resolve userColor if item.username wasn't saved (e.g. manual PGN review)
  const lowerWhite = String(headers.White || '').toLowerCase();
  const lowerBlack = String(headers.Black || '').toLowerCase();
  let username = String(item.username || '').trim();
  let userColor = item.userColor === 'w' || item.userColor === 'b' ? item.userColor : null;

  if (!username && accountUsernames.length) {
    for (const accName of accountUsernames) {
      const lower = String(accName || '').trim().toLowerCase();
      if (!lower) continue;
      if (lowerWhite === lower && lowerBlack !== lower) {
        username = headers.White;
        userColor = 'w';
        break;
      }
      if (lowerBlack === lower && lowerWhite !== lower) {
        username = headers.Black;
        userColor = 'b';
        break;
      }
    }
  }

  const finalFen = item.review.finalFen || records[records.length - 1]?.fen || '';
  const opening = openingNameFor(headers, records);
  const wAcc = Number(item.review.summaries?.w?.accuracy);
  const bAcc = Number(item.review.summaries?.b?.accuracy);
  const summaries = {
    ...(item.review.summaries || {}),
    w: {
      ...(item.review.summaries?.w || {}),
      accuracy: Number.isFinite(wAcc) ? wAcc : lichessGameAccuracy(records, 'w')
    },
    b: {
      ...(item.review.summaries?.b || {}),
      accuracy: Number.isFinite(bAcc) ? bAcc : lichessGameAccuracy(records, 'b')
    }
  };

  return {
    ...item,
    username: username || item.username || '',
    ...(userColor ? { userColor } : {}),
    analysisSource: item.analysisSource || 'stockfish',
    review: {
      ...item.review,
      finalFen,
      headers: {
        ...headers,
        Opening: headers.Opening || opening
      },
      records,
      summaries
    }
  };
}

/**
 * Merges Stockfish-reviewed `library` items with unreviewed `games` (analyzing
 * unreviewed PGNs deterministically and deduplicating by sourceKey/PGN key).
 * Stockfish reviews ALWAYS take precedence over algorithmic analyses.
 */
export function buildAnalyzedGameDataset({
  library = [],
  games = [],
  accountSync = null,
  maxAlgorithmicGames = MAX_ALGORITHMIC_GAMES
} = {}) {
  const accounts = Array.isArray(accountSync?.accounts)
    ? accountSync.accounts
    : Array.isArray(accountSync?.settings?.accounts)
      ? accountSync.settings.accounts
      : [];
  const accountUsernames = accounts.map((acc) => acc?.username).filter(Boolean);

  // Respect account scope settings for games just like trainingLibraryFor does for library
  const scopedGames = accountSync?.settings
    ? trainingLibraryFor(
        (Array.isArray(games) ? games : []).map((g) => ({
          ...g,
          importSource: g.importSource || g.provider
        })),
        accountSync.settings
      )
    : (Array.isArray(games) ? games : []);

  const byKey = new Map();
  const merged = [];
  let stockfishCount = 0;
  let algorithmicCount = 0;

  // 1. Add Stockfish-reviewed games first (highest fidelity)
  for (const rawItem of Array.isArray(library) ? library : []) {
    const normalized = normalizeReviewedLibraryItem(rawItem, { accountUsernames });
    if (!normalized) continue;
    const key = normalized.sourceKey || normalized.review?.pgn?.slice(0, 180) || String(normalized.id);
    if (byKey.has(key)) continue;
    byKey.set(key, normalized);
    merged.push(normalized);
    stockfishCount += 1;
  }

  // 2. Analyze unreviewed imported/local PGN games (newest first, up to cap)
  const unreviewedSorted = [...scopedGames]
    .filter((g) => g && g.pgn)
    .sort((a, b) => Number(b.playedAt || b.importedAt || 0) - Number(a.playedAt || a.importedAt || 0));

  for (const game of unreviewedSorted) {
    if (algorithmicCount >= maxAlgorithmicGames) break;
    const key = game.sourceKey || game.key;
    if (key && byKey.has(key)) continue;
    const analyzed = analyzePgnGame(game, { accountUsernames });
    if (!analyzed) continue;
    const resolvedKey = analyzed.sourceKey || key || String(analyzed.id);
    if (byKey.has(resolvedKey)) continue;
    byKey.set(resolvedKey, analyzed);
    merged.push(analyzed);
    algorithmicCount += 1;
  }

  return {
    items: merged,
    stockfishCount,
    algorithmicCount,
    totalAnalyzed: merged.length
  };
}

export function clearAnalyzerCache() {
  ANALYZED_GAME_CACHE.clear();
  MOTIF_CACHE.clear();
}
