import { Chess } from 'chess.js';

export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const WIN_COEFFICIENT = 0.00368208;

export function expectedScoreForColor(whiteCp, color) {
  const whiteScore = 1 / (1 + Math.exp(-WIN_COEFFICIENT * whiteCp));
  return color === 'w' ? whiteScore : 1 - whiteScore;
}

export function hasForcingBestMove(record) {
  const uci = record.classification?.bestMoveUci || record.engineBefore?.bestMoveUci;
  if (!uci || uci.length < 4) return false;
  try {
    const position = new Chess(record.prevFen);
    const move = position.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
    return Boolean(move && (move.captured || move.promotion || /[+#]/.test(move.san)));
  } catch (_error) { return false; }
}

export function sanForUci(fen, uci) {
  if (!uci || uci.length < 4) return '';
  try {
    const chess = new Chess(fen);
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' })?.san || '';
  } catch (_error) { return ''; }
}
