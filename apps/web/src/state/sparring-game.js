import { Chess } from 'chess.js';
import { START_FEN } from './library.js';

const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9 });
const STARTING_COUNTS = Object.freeze({ p: 8, n: 2, b: 2, r: 2, q: 1 });
const DISPLAY_ORDER = ['q', 'r', 'b', 'n', 'p'];

export const PIECE_SYMBOLS = Object.freeze({
  w: Object.freeze({ q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' }),
  b: Object.freeze({ q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' })
});

/**
 * Resolves a side selection ('w' | 'b' | 'random') to 'w' or 'b'.
 * Deterministic for any given seed so tests and UI state transitions stay predictable.
 */
export function resolvePlayerColor(choice, seed = 0) {
  if (choice === 'w' || choice === 'b') return choice;
  const n = Math.abs(Math.trunc(Number(seed) || 0));
  return n % 2 === 0 ? 'w' : 'b';
}

/**
 * Computes captured pieces and net material lead directly from a FEN string.
 * Never exposes engine evaluation scores.
 */
export function computeMaterialBalance(fen = START_FEN) {
  const remaining = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 }
  };

  try {
    const chess = new Chess(fen);
    for (const row of chess.board()) {
      for (const cell of row) {
        if (!cell || cell.type === 'k') continue;
        if (remaining[cell.color]?.[cell.type] !== undefined) {
          remaining[cell.color][cell.type] += 1;
        }
      }
    }
  } catch (_error) {
    return {
      capturedByWhite: [],
      capturedByBlack: [],
      whiteAdvantage: 0,
      blackAdvantage: 0
    };
  }

  const capturedByWhite = [];
  const capturedByBlack = [];
  let whiteMaterial = 0;
  let blackMaterial = 0;

  for (const type of DISPLAY_ORDER) {
    whiteMaterial += remaining.w[type] * PIECE_VALUES[type];
    blackMaterial += remaining.b[type] * PIECE_VALUES[type];

    const missingBlack = Math.max(0, STARTING_COUNTS[type] - remaining.b[type]);
    for (let i = 0; i < missingBlack; i += 1) capturedByWhite.push(type);

    const missingWhite = Math.max(0, STARTING_COUNTS[type] - remaining.w[type]);
    for (let i = 0; i < missingWhite; i += 1) capturedByBlack.push(type);
  }

  const diff = whiteMaterial - blackMaterial;
  return {
    capturedByWhite,
    capturedByBlack,
    whiteAdvantage: diff > 0 ? diff : 0,
    blackAdvantage: diff < 0 ? Math.abs(diff) : 0
  };
}

/**
 * Rewinds sparring history to before the player's most recent move.
 * If the player plays Black and only White's move 1 is on the board, takeback is unavailable.
 */
export function computeTakebackState({ history = [], talk = [], playerColor = 'w' } = {}) {
  if (!Array.isArray(history) || history.length === 0) {
    return { canTakeback: false, history: [], fen: START_FEN, timelineMove: null, talk: [] };
  }

  let lastPlayerIndex = -1;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]?.color === playerColor) {
      lastPlayerIndex = i;
      break;
    }
  }

  if (lastPlayerIndex < 0) {
    return { canTakeback: false, history, fen: history[history.length - 1]?.fen || START_FEN, timelineMove: null, talk };
  }

  const nextHistory = history.slice(0, lastPlayerIndex);
  const lastEntry = nextHistory[nextHistory.length - 1] || null;
  const nextFen = lastEntry?.fen || START_FEN;
  const nextTimeline = lastEntry?.from && lastEntry?.to
    ? { id: `undo-${nextHistory.length}-${lastEntry.from}-${lastEntry.to}`, from: lastEntry.from, to: lastEntry.to }
    : null;
  const maxPly = nextHistory.length;
  const nextTalk = Array.isArray(talk)
    ? talk.filter((entry) => Number(entry?.ply || 0) <= maxPly)
    : [];

  return {
    canTakeback: true,
    history: nextHistory,
    fen: nextFen,
    timelineMove: nextTimeline,
    talk: nextTalk
  };
}

/**
 * Generates a standard PGN from a sparring move history for handoff to
 * Game Review or the Analysis board (never shown live during sparring).
 */
export function buildSparringPgn({
  history = [],
  playerColor = 'w',
  persona = null,
  resignedBy = null
} = {}) {
  const chess = new Chess(START_FEN);
  const whiteName = playerColor === 'w' ? 'You' : (persona?.name || 'Maia Bot');
  const blackName = playerColor === 'b' ? 'You' : (persona?.name || 'Maia Bot');

  for (const entry of history) {
    if (!entry?.from || !entry?.to) continue;
    try {
      chess.move({
        from: entry.from,
        to: entry.to,
        ...(entry.promotion ? { promotion: entry.promotion } : {})
      });
    } catch (_error) {
      break;
    }
  }

  let result = '*';
  if (resignedBy === 'w') result = '0-1';
  else if (resignedBy === 'b') result = '1-0';
  else if (chess.isCheckmate()) result = chess.turn() === 'w' ? '0-1' : '1-0';
  else if (chess.isDraw()) result = '1/2-1/2';

  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
  chess.setHeader('Event', 'OpenChessCoach Sparring');
  chess.setHeader('Site', 'OpenChessCoach');
  chess.setHeader('Date', date);
  chess.setHeader('White', whiteName);
  chess.setHeader('Black', blackName);
  if (persona?.elo) {
    chess.setHeader(playerColor === 'w' ? 'BlackElo' : 'WhiteElo', String(persona.elo));
  }
  chess.setHeader('Result', result);

  return chess.pgn();
}
