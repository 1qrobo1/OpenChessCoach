import { Chess } from 'chess.js';
import { hasForcingBestMove } from '../utils/chess.js';

export function trainingCandidates(library, mode = 'critical') {
  return library.flatMap((item) => (item.review?.records || [])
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
    })));
}

export function uniqueUnservedWoodpeckerPositions(positions, servedKeys) {
  const seen = new Set(servedKeys);
  return positions.filter((position) => {
    if (!position?.puzzleKey || seen.has(position.puzzleKey)) return false;
    seen.add(position.puzzleKey);
    return true;
  });
}

export function normalizePublicWoodpeckerPuzzles(puzzles) {
  return (Array.isArray(puzzles) ? puzzles : []).flatMap(({ puzzle, game }) => {
    if (!puzzle?.solution?.[0] || !game?.pgn) return [];
    try {
      const parsedGame = new Chess();
      parsedGame.loadPgn(game.pgn);
      const history = parsedGame.history({ verbose: true });
      const answerUci = puzzle.solution[0];
      const startPly = Number(puzzle.initialPly);
      const offsets = [-1, 0, -2, 1, -3, 2];
      let positionFen;
      let answer;
      for (const offset of offsets) {
        const plies = startPly + offset;
        if (!Number.isInteger(plies) || plies < 0 || plies > history.length) continue;
        const candidate = new Chess();
        for (const move of history.slice(0, plies)) {
          candidate.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
        }
        try {
          const beforeMoveFen = candidate.fen();
          const firstMove = candidate.move({ from: answerUci.slice(0, 2), to: answerUci.slice(2, 4), ...(answerUci[4] ? { promotion: answerUci[4] } : {}) });
          if (firstMove) { positionFen = beforeMoveFen; answer = firstMove; break; }
        } catch (_error) { /* Try the neighboring ply; Lichess indexes the start ply in game plies. */ }
      }
      if (!positionFen || !answer) return [];
      const fen = positionFen;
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
        prevFen: fen,
        source,
        sourceId: puzzle.id,
        sourceKey: puzzle.id,
        puzzleKey: `woodpecker-public-${puzzle.id}`,
        themes: puzzle.themes || [],
        classification: { type: 'tactic', bestMove: answer.san, bestMoveUci: answerUci, winDrop: 0 }
      }];
    } catch (_error) { return []; }
  });
}
