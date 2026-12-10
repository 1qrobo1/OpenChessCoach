import { Chess } from 'chess.js';
import { buildSolutionLine } from '../src/state/training.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function fixture({ id, title, fen, solution, themes = ['tactic'], alternateMate = null }) {
  const line = buildSolutionLine(fen, solution);
  if (line.length !== solution.length) throw new Error(`Fixture ${id} has an illegal solution line`);
  const turn = new Chess(fen).turn();
  const [, , , , , fullmove] = fen.split(' ');
  return {
    puzzleKey: `fixture-${id}`,
    sourceId: id,
    sourceKey: id,
    source: `Test fixture · ${title}`,
    title,
    ply: 0,
    moveNumber: Number(fullmove) || 1,
    color: turn,
    san: line[0].san,
    uci: solution[0],
    answerUci: solution[0],
    prevFen: fen,
    solution,
    solutionLine: line,
    themes,
    alternateMate,
    classification: { type: 'tactic', bestMove: line[0].san, bestMoveUci: solution[0], winDrop: 0 }
  };
}

export const PUZZLE_FIXTURES = [
  fixture({
    id: 'mate-in-one',
    title: 'One-move mate',
    fen: '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',
    solution: ['f7g7'],
    themes: ['mateIn1', 'mate']
  }),
  fixture({
    id: 'two-ply',
    title: 'Two-ply solution',
    fen: START_FEN,
    solution: ['e2e4', 'e7e5'],
    themes: ['opening']
  }),
  fixture({
    id: 'four-ply',
    title: 'Four-ply solution',
    fen: START_FEN,
    solution: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
    themes: ['development']
  }),
  fixture({
    id: 'seven-ply',
    title: 'Seven-ply solution',
    fen: START_FEN,
    solution: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'd2d3'],
    themes: ['italian']
  }),
  fixture({
    id: 'alternate-mate',
    title: 'Alternate mate',
    fen: '7k/8/5K2/8/8/8/8/R6R w - - 0 1',
    solution: ['a1a8'],
    themes: ['mateIn1', 'mate'],
    alternateMate: 'a1g1'
  })
];

export function fixtureByKey(key) {
  return PUZZLE_FIXTURES.find((puzzle) => puzzle.puzzleKey === key);
}