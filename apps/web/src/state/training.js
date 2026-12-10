import { Chess } from 'chess.js';
import core from '@openchesscoach/core';
import { hasForcingBestMove } from '../utils/chess.js';

export const BLUNDER_FIX_ACCEPTED_TYPES = Object.freeze(['good', 'excellent', 'best', 'great', 'only-move']);

export function isBlunderFixAccepted(classification) {
  const type = typeof classification === 'string' ? classification : classification?.type;
  return BLUNDER_FIX_ACCEPTED_TYPES.includes(type);
}

// A Blunder Fix attempt is compared as a single position, not as a game, so
// the classifier should not treat it as an opening-book sequence.
export function classifyBlunderFixMove(record, before, after) {
  return core.classifyMove(record, 99, [record], before, after);
}

function playerColorForItem(item) {
  const username = String(item?.username || '').trim().toLowerCase();
  if (!username) return null;
  const headers = item?.review?.headers || {};
  if (String(headers.White || '').trim().toLowerCase() === username) return 'w';
  if (String(headers.Black || '').trim().toLowerCase() === username) return 'b';
  return null;
}

export function trainingCandidates(library, mode = 'critical', options = {}) {
  const playerOnly = Boolean(options?.playerOnly);
  return (Array.isArray(library) ? library : []).flatMap((item) => {
    const ownedColor = playerOnly ? playerColorForItem(item) : null;
    return (item.review?.records || [])
      .filter((record) => !ownedColor || record.color === ownedColor)
      .filter((record) => mode === 'conversion'
        ? Number(record.classification?.beforeCp || 0) * (record.color === 'w' ? 1 : -1) > 150 && ['inaccuracy', 'miss'].includes(record.classification?.type)
        : mode === 'tactics'
          ? record.classification?.type !== 'book' && record.uci !== (record.classification?.bestMoveUci || record.engineBefore?.bestMoveUci) && hasForcingBestMove(record)
          : ['blunder', 'mistake', 'miss'].includes(record.classification?.type))
      .map((record) => ({
        ...record,
        source: item.title,
        sourceId: item.id,
        sourceKey: item.sourceKey,
        answerUci: record.classification?.bestMoveUci || record.bestMoveUci || record.engineBefore?.bestMoveUci,
        puzzleKey: `${item.id}-${record.ply}`
      }));
  });
}

// ---------------------------------------------------------------------------
// Blunder Repeat spaced-repetition scheduler (Leitner boxes)
// ---------------------------------------------------------------------------

export const BLUNDER_REPEAT_KEY = 'openchesscoach.blunderRepeat';
export const BLUNDER_REPEAT_MAX_BOX = 5;
export const BLUNDER_REPEAT_INTERVALS_MS = Object.freeze([
  0, // box 0: repeat immediately in queue when missed
  10 * 60 * 1000, // box 1: 10 minutes
  24 * 60 * 60 * 1000, // box 2: 1 day
  3 * 24 * 60 * 60 * 1000, // box 3: 3 days
  7 * 24 * 60 * 60 * 1000, // box 4: 7 days
  14 * 24 * 60 * 60 * 1000 // box 5: 14 days (mastered)
]);

export function readBlunderRepeat() {
  try {
    const stored = JSON.parse(localStorage.getItem(BLUNDER_REPEAT_KEY) || '{}');
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  } catch (_error) {
    return {};
  }
}

export function saveBlunderRepeat(map) {
  try { localStorage.setItem(BLUNDER_REPEAT_KEY, JSON.stringify(map || {})); }
  catch (_error) { /* Keep in-memory schedule if storage is unavailable. */ }
}

export function blunderRepeatIntervalLabel(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  if (safe < 60 * 1000) return 'right away';
  const minutes = Math.round(safe / (60 * 1000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(safe / (60 * 60 * 1000));
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function recordBlunderRepeat(store, puzzleKey, solved, { firstTry = true, now = Date.now() } = {}) {
  const current = store && typeof store === 'object' ? store : {};
  if (!puzzleKey) return current;
  const previous = current[puzzleKey] || {};
  const prevBox = Number.isInteger(previous.box) && previous.box >= 0 ? Math.min(previous.box, BLUNDER_REPEAT_MAX_BOX) : 0;
  let nextBox;
  let dueAt;
  if (!solved) {
    nextBox = 0;
    dueAt = now;
  } else if (!firstTry) {
    nextBox = 1;
    dueAt = now + BLUNDER_REPEAT_INTERVALS_MS[1];
  } else {
    nextBox = Math.min(prevBox + 1, BLUNDER_REPEAT_MAX_BOX);
    dueAt = now + BLUNDER_REPEAT_INTERVALS_MS[nextBox];
  }
  return {
    ...current,
    [puzzleKey]: {
      box: nextBox,
      dueAt,
      attempts: Number(previous.attempts || 0) + 1,
      correct: Number(previous.correct || 0) + (solved ? 1 : 0),
      lapses: Number(previous.lapses || 0) + (solved ? 0 : 1),
      streak: solved && firstTry ? Number(previous.streak || 0) + 1 : 0,
      lastReviewed: now,
      lastOutcome: solved ? (firstTry ? 'solved' : 'retry-solved') : 'missed'
    }
  };
}

export function blunderRepeatSummary(candidates, repeatMap = {}, now = Date.now()) {
  const list = Array.isArray(candidates) ? candidates : [];
  let due = 0;
  let fresh = 0;
  let mastered = 0;
  let missed = 0;
  let nextDueAt = null;
  for (const candidate of list) {
    const entry = repeatMap?.[candidate?.puzzleKey];
    if (!entry || !Number.isFinite(Number(entry.dueAt))) {
      fresh += 1;
      continue;
    }
    if (entry.lastOutcome === 'missed' || Number(entry.lapses || 0) > 0 && Number(entry.box || 0) <= 1) missed += 1;
    if (Number(entry.dueAt) <= now) {
      due += 1;
    } else {
      if (Number(entry.box || 0) >= 3) mastered += 1;
      if (nextDueAt === null || Number(entry.dueAt) < nextDueAt) nextDueAt = Number(entry.dueAt);
    }
  }
  return { total: list.length, due, fresh, missed, mastered, scheduled: list.length - due - fresh, nextDueAt };
}

export function orderBlunderRepeatCandidates(candidates, repeatMap = {}, { filter = 'due', now = Date.now() } = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const due = [];
  const fresh = [];
  const scheduled = [];
  for (const candidate of list) {
    const entry = repeatMap?.[candidate?.puzzleKey];
    if (!entry || !Number.isFinite(Number(entry.dueAt))) {
      fresh.push(candidate);
    } else if (Number(entry.dueAt) <= now) {
      due.push({ candidate, entry });
    } else {
      scheduled.push({ candidate, entry });
    }
  }
  due.sort((a, b) =>
    Number(b.entry.lapses || 0) - Number(a.entry.lapses || 0)
    || Number(a.entry.dueAt || 0) - Number(b.entry.dueAt || 0));
  fresh.sort((a, b) => Number(b.classification?.winDrop || 0) - Number(a.classification?.winDrop || 0));
  scheduled.sort((a, b) => Number(a.entry.dueAt || 0) - Number(b.entry.dueAt || 0));

  if (filter === 'missed') {
    const onlyMissed = [...due, ...scheduled]
      .filter(({ entry }) => entry.lastOutcome === 'missed' || (Number(entry.lapses || 0) > 0 && Number(entry.box || 0) <= 1))
      .map(({ candidate }) => candidate);
    return onlyMissed;
  }
  if (filter === 'all') {
    return [...due.map((item) => item.candidate), ...fresh, ...scheduled.map((item) => item.candidate)];
  }
  const active = [...due.map((item) => item.candidate), ...fresh];
  return active.length ? active : scheduled.map((item) => item.candidate);
}

export function uniqueUnservedWoodpeckerPositions(positions, servedKeys) {
  const seen = new Set(servedKeys);
  return positions.filter((position) => {
    if (!position?.puzzleKey || seen.has(position.puzzleKey)) return false;
    seen.add(position.puzzleKey);
    return true;
  });
}

// Lichess puzzle solutions are complete UCI sequences: player move, forced
// opponent reply, player move, and so on. Build the full line up front so the
// solver can replay any length, keep the opponent replies in sync, and hand the
// complete line to the analysis screen.
export function buildSolutionLine(fen, uciMoves) {
  const moves = (Array.isArray(uciMoves) ? uciMoves : [])
    .map((uci) => String(uci || '').trim().toLowerCase())
    .filter((uci) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci));
  if (!fen || !moves.length) return [];
  let position;
  try { position = new Chess(fen); } catch (_error) { return []; }
  const line = [];
  for (const uci of moves) {
    let move;
    try {
      move = position.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
    } catch (_error) { return []; }
    if (!move) return [];
    const before = move.before || fen;
    const [, , , , , fullmove] = before.split(' ');
    line.push({
      uci,
      san: move.san,
      from: move.from,
      to: move.to,
      promotion: move.promotion || null,
      color: move.color,
      moveNumber: Number(fullmove) || 1,
      fenBefore: before,
      fenAfter: move.after || position.fen()
    });
  }
  return line;
}

export function solutionLineForPuzzle(puzzle) {
  if (Array.isArray(puzzle?.solutionLine) && puzzle.solutionLine.length) return puzzle.solutionLine;
  const moves = Array.isArray(puzzle?.solution) && puzzle.solution.length
    ? puzzle.solution
    : puzzle?.answerUci ? [puzzle.answerUci] : [];
  return buildSolutionLine(puzzle?.prevFen, moves);
}

export function normalizePublicWoodpeckerPuzzles(puzzles) {
  return (Array.isArray(puzzles) ? puzzles : []).flatMap((entry) => {
    const puzzle = entry?.puzzle;
    const game = entry?.game;
    if (!puzzle?.solution?.[0]) return [];
    const solution = puzzle.solution.map((uci) => String(uci || '').trim().toLowerCase());
    const answerUci = solution[0];

    // Fast path for direct FEN Lichess CC0 puzzles (Offline 1,521-puzzle bank & 6.15M Online Dataset)
    if (puzzle.fen && !game?.pgn) {
      try {
        const line = buildSolutionLine(puzzle.fen, solution);
        if (line.length !== solution.length) return [];
        const answer = line[0];
        const [, turn, , , , fullmove] = String(puzzle.fen).split(' ');
        return [{
          ply: Number(puzzle.initialPly) || 1,
          moveNumber: Number(fullmove) || 1,
          color: turn === 'b' ? 'b' : 'w',
          san: answer.san,
          uci: answerUci,
          answerUci,
          solution,
          solutionLine: line,
          prevFen: puzzle.fen,
          source: entry.source ? `${entry.source} · #${puzzle.id}` : `Lichess CC0 · #${puzzle.id}`,
          sourceId: puzzle.id,
          sourceKey: puzzle.id,
          puzzleKey: `lichess-cc0-${puzzle.id}`,
          themes: Array.isArray(puzzle.themes) ? puzzle.themes : [],
          rating: Number(puzzle.rating) || 1500,
          classification: { type: 'tactic', bestMove: answer.san, bestMoveUci: answerUci, winDrop: 0 }
        }];
      } catch (_error) { return []; }
    }

    if (!game?.pgn) return [];
    try {
      const parsedGame = new Chess();
      parsedGame.loadPgn(game.pgn);
      const history = parsedGame.history({ verbose: true });
      const startPly = Number(puzzle.initialPly);
      const offsets = [-1, 0, -2, 1, -3, 2];
      let positionFen;
      let solutionLine;
      for (const offset of offsets) {
        const plies = startPly + offset;
        if (!Number.isInteger(plies) || plies < 0 || plies > history.length) continue;
        const candidate = new Chess();
        for (const move of history.slice(0, plies)) {
          candidate.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
        }
        const beforeMoveFen = candidate.fen();
        const line = buildSolutionLine(beforeMoveFen, solution);
        if (line.length === solution.length) { positionFen = beforeMoveFen; solutionLine = line; break; }
      }
      if (!positionFen || !solutionLine?.length) return [];
      const fen = positionFen;
      const answer = solutionLine[0];
      const [, turn, , , , fullmove] = fen.split(' ');
      const white = game.players?.find((player) => player.color === 'white')?.name || 'White';
      const black = game.players?.find((player) => player.color === 'black')?.name || 'Black';
      const source = `Lichess ${game.perf || 'game'} · ${white} vs ${black} · Puzzle ${puzzle.id}`;
      return [{
        ply: startPly,
        moveNumber: Number(fullmove) || 1,
        color: turn,
        san: answer.san,
        uci: answerUci,
        answerUci,
        solution,
        solutionLine,
        prevFen: fen,
        source,
        sourceId: puzzle.id,
        sourceKey: puzzle.id,
        puzzleKey: `woodpecker-public-${puzzle.id}`,
        themes: puzzle.themes || [],
        rating: Number(puzzle.rating) || 1500,
        classification: { type: 'tactic', bestMove: answer.san, bestMoveUci: answerUci, winDrop: 0 }
      }];
    } catch (_error) { return []; }
  });
}

// ---------------------------------------------------------------------------
// Async, chunked normalization for large public puzzle pools
// ---------------------------------------------------------------------------
//
// normalizePublicWoodpeckerPuzzles() is synchronous, so a large pool blocks the
// main thread for seconds. This version walks the pool in chunks, yielding to
// the event loop between chunks, and caches every normalized position in
// memory keyed by puzzle id, so a repeat pool costs one Map lookup per puzzle.
// The synchronous function and its signature are unchanged.

export const MAX_WOODPECKER_CACHE = 500;
const woodpeckerNormalizeCache = new Map();

// Number of puzzle ids currently cached (tests and diagnostics only).
export function woodpeckerNormalizeCacheSize() {
  return woodpeckerNormalizeCache.size;
}

export function clearWoodpeckerNormalizeCache() {
  woodpeckerNormalizeCache.clear();
}

function normalizePublicWoodpeckerEntry(entry, cache, maxEntries = MAX_WOODPECKER_CACHE) {
  const cacheKey = entry?.puzzle?.id;
  if (cache && cacheKey !== undefined && cache.has(cacheKey)) {
    const cached = cache.get(cacheKey);
    cache.delete(cacheKey);
    cache.set(cacheKey, cached);
    return cached ? [cached] : [];
  }
  const normalized = normalizePublicWoodpeckerPuzzles([entry]);
  if (cache && cacheKey !== undefined && maxEntries > 0) {
    if (cache.has(cacheKey)) cache.delete(cacheKey);
    while (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
    cache.set(cacheKey, normalized[0] ?? null);
  }
  return normalized;
}

// Same output order and contents as the synchronous function. `chunkSize`
// controls how many puzzles are normalized between yields; `schedule` lets a
// caller supply its own yield (the default is a macrotask turn).
export async function normalizePublicWoodpeckerPuzzlesAsync(puzzles, options = {}) {
  const list = Array.isArray(puzzles) ? puzzles : [];
  const chunkSize = Number.isInteger(options.chunkSize) && options.chunkSize > 0 ? options.chunkSize : 50;
  const schedule = typeof options.schedule === 'function'
    ? options.schedule
    : () => new Promise((resolve) => setTimeout(resolve, 0));
  const normalized = [];
  for (let start = 0; start < list.length; start += chunkSize) {
    if (start > 0) await schedule();
    const end = Math.min(start + chunkSize, list.length);
    for (let index = start; index < end; index += 1) {
      normalized.push(...normalizePublicWoodpeckerEntry(list[index], woodpeckerNormalizeCache));
    }
    if (typeof options.onProgress === 'function') options.onProgress(end, list.length);
  }
  return normalized;
}
