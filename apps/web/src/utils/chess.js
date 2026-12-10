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

// Extract per-move clock stamps ([%clk H:MM:SS]) from a PGN's movetext.
// Clock comments appear in move order (one per played move), so index === ply.
// Returns [] when the PGN carries no clock data.
export function parseClockComments(pgn) {
  const text = String(pgn || '');
  const stamps = (text.match(/\[%clk\s+([^\]\s]+)\]/g) || [])
    .map((token) => token.match(/\[%clk\s+([^\]\s]+)\]/)[1]);
  const padSec = (sec) => {
    const [whole, frac] = sec.split('.');
    const padded = whole.padStart(2, '0');
    return frac !== undefined ? `${padded}.${frac}` : padded;
  };
  return stamps.map((value) => {
    const parts = value.split(':');
    if (
      parts.length === 3
      && /^\d+$/.test(parts[0])
      && /^\d+$/.test(parts[1])
      && /^\d+(?:\.\d+)?$/.test(parts[2])
    ) {
      const [hours, minutes, seconds] = [parts[0], parts[1].padStart(2, '0'), padSec(parts[2])];
      return hours === '0' ? `${minutes}:${seconds}` : `${hours}:${minutes}:${seconds}`;
    }
    if (
      parts.length === 2
      && /^\d+$/.test(parts[0])
      && /^\d+(?:\.\d+)?$/.test(parts[1])
    ) {
      return `${parts[0].padStart(2, '0')}:${padSec(parts[1])}`;
    }
    return '';
  }).filter(Boolean);
}
