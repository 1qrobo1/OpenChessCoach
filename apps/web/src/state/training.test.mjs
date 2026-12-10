import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  blunderRepeatIntervalLabel, blunderRepeatSummary, normalizePublicWoodpeckerPuzzles,
  orderBlunderRepeatCandidates, recordBlunderRepeat, trainingCandidates, uniqueUnservedWoodpeckerPositions
} from './training.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// A minimal reviewed record with the shape /api/review produces.
function record(ply, overrides = {}) {
  const base = {
    ply,
    moveNumber: 1,
    color: 'w',
    san: 'e4',
    uci: 'e2e4',
    prevFen: START_FEN,
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    classification: { type: 'excellent', beforeCp: 20, afterCp: 10, bestMove: 'd2d4', bestMoveUci: 'd2d4', winDrop: 1, centipawnLoss: 10 },
    engineBefore: { rawCp: 20, bestMove: 'd2d4', bestMoveUci: 'd2d4' },
    ...overrides
  };
  if (overrides.classification) base.classification = { ...record(ply).classification, ...overrides.classification };
  return base;
}

function libraryItem(records, { id = 1, title = 'Test game' } = {}) {
  return { id, title, sourceKey: `key-${id}`, review: { records } };
}

test('critical mode keeps only blunder, mistake, and miss records', () => {
  const records = [
    record(0, { classification: { type: 'book' } }),
    record(1, { classification: { type: 'excellent' } }),
    record(2, { classification: { type: 'inaccuracy' } }),
    record(3, { classification: { type: 'mistake' } }),
    record(4, { classification: { type: 'blunder' } }),
    record(5, { classification: { type: 'miss' } })
  ];
  const candidates = trainingCandidates([libraryItem(records)]);
  assert.deepEqual(candidates.map((candidate) => candidate.classification.type), ['mistake', 'blunder', 'miss']);
});

test('critical mode is the default', () => {
  const records = [record(0, { classification: { type: 'blunder' } }), record(1, { classification: { type: 'good' } })];
  assert.equal(trainingCandidates([libraryItem(records)]).length, trainingCandidates([libraryItem(records)], 'critical').length);
});

test('conversion mode keeps only advantage-losing inaccuracies and misses', () => {
  const records = [
    record(0, { color: 'w', classification: { type: 'inaccuracy', beforeCp: 600, afterCp: 480 } }),
    record(1, { color: 'b', classification: { type: 'miss', beforeCp: -600, afterCp: -400 } }),
    record(2, { color: 'w', classification: { type: 'inaccuracy', beforeCp: 100, afterCp: 40 } }),
    record(3, { color: 'b', classification: { type: 'inaccuracy', beforeCp: -100, afterCp: -40 } }),
    record(4, { color: 'w', classification: { type: 'blunder', beforeCp: 900, afterCp: -300 } })
  ];
  const candidates = trainingCandidates([libraryItem(records)], 'conversion');
  assert.deepEqual(candidates.map((candidate) => candidate.ply), [0, 1]);
});

test('candidates carry the source metadata, puzzle key, and answer move', () => {
  const candidates = trainingCandidates([libraryItem([record(3, { classification: { type: 'blunder', bestMoveUci: 'd2d4' } })], { id: 7, title: 'My game' })]);
  assert.equal(candidates.length, 1);
  const candidate = candidates[0];
  assert.equal(candidate.source, 'My game');
  assert.equal(candidate.sourceId, 7);
  assert.equal(candidate.sourceKey, 'key-7');
  assert.equal(candidate.puzzleKey, '7-3');
  assert.equal(candidate.answerUci, 'd2d4');
});

test('answerUci falls back from classification to record to engine evaluation', () => {
  const classificationOnly = trainingCandidates([libraryItem([record(0, { classification: { type: 'blunder', bestMoveUci: 'a1a1x' } })])])[0];
  assert.equal(classificationOnly.answerUci, 'a1a1x');
  const recordOnly = trainingCandidates([libraryItem([record(0, { classification: { type: 'blunder', bestMoveUci: undefined }, bestMoveUci: 'e2e4' })])])[0];
  assert.equal(recordOnly.answerUci, 'e2e4');
  const engineOnly = trainingCandidates([libraryItem([record(0, {
    classification: { type: 'blunder', bestMoveUci: undefined },
    bestMoveUci: undefined,
    engineBefore: { rawCp: 10, bestMoveUci: 'g1f3' }
  })])])[0];
  assert.equal(engineOnly.answerUci, 'g1f3');
});

test('tactics mode keeps only non-book moves with a forcing engine best move', () => {
  const chess = new Chess();
  for (const san of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6']) chess.move(san);
  const hangingFen = chess.fen(); // White to move; Qxf7# is a forcing best move.
  const records = [
    record(6, { prevFen: hangingFen, uci: 'a2a3', classification: { type: 'inaccuracy', bestMoveUci: 'h5f7' } }),
    record(7, { classification: { type: 'inaccuracy', bestMoveUci: 'd2d4' } }),
    record(8, { prevFen: hangingFen, uci: 'h5f7', classification: { type: 'inaccuracy', bestMoveUci: 'h5f7' } }),
    record(9, { prevFen: hangingFen, uci: 'a2a3', classification: { type: 'book', bestMoveUci: 'h5f7' } })
  ];
  const candidates = trainingCandidates([libraryItem(records)], 'tactics');
  assert.deepEqual(candidates.map((candidate) => candidate.ply), [6]);
});

test('uniqueUnservedWoodpeckerPositions filters served keys and dedupes the batch', () => {
  const positions = [{ puzzleKey: 'a' }, { puzzleKey: 'b' }, { puzzleKey: 'a' }, { puzzleKey: 'c' }, { prevFen: 'x' }];
  const fresh = uniqueUnservedWoodpeckerPositions(positions, new Set(['b']));
  assert.deepEqual(fresh.map((position) => position.puzzleKey), ['a', 'c']);
});

test('normalizePublicWoodpeckerPuzzles builds a playable position from a Lichess entry', () => {
  const chess = new Chess();
  for (const san of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']) chess.move(san);
  const puzzles = [{
    puzzle: { id: 'probe-1', initialPly: 6, rating: 1500, themes: ['mate'], solution: ['h5f7'] },
    game: { id: 'g1', pgn: chess.pgn(), perf: 'Blitz', players: [{ name: 'Ann', color: 'white' }, { name: 'Bob', color: 'black' }] }
  }];
  const [position] = normalizePublicWoodpeckerPuzzles(puzzles);
  assert.equal(position.puzzleKey, 'woodpecker-public-probe-1');
  assert.equal(position.answerUci, 'h5f7');
  assert.equal(position.san, 'Qxf7#');
  assert.equal(position.color, 'w');
  assert.ok(position.source.includes('Ann') && position.source.includes('Bob'));
  const replay = new Chess(position.prevFen);
  assert.equal(replay.move({ from: 'h5', to: 'f7' }).san, 'Qxf7#');
});

test('normalizePublicWoodpeckerPuzzles tolerates a one-ply indexing offset', () => {
  const chess = new Chess();
  for (const san of ['d4', 'd5', 'c4', 'e6']) chess.move(san);
  const puzzles = [{
    puzzle: { id: 'probe-2', initialPly: 5, themes: [], solution: ['g1f3'] },
    game: { id: 'g2', pgn: chess.pgn(), players: [] }
  }];
  const [position] = normalizePublicWoodpeckerPuzzles(puzzles);
  assert.equal(position.answerUci, 'g1f3');
  const replay = new Chess(position.prevFen);
  assert.equal(replay.move({ from: 'g1', to: 'f3' }).san, 'Nf3');
});

test('normalizePublicWoodpeckerPuzzles skips unusable entries', () => {
  const chess = new Chess();
  for (const san of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']) chess.move(san);
  const pgn = chess.pgn();
  const puzzles = [
    { puzzle: { id: 'no-solution', initialPly: 6, solution: [] }, game: { pgn } },
    { puzzle: { id: 'no-pgn', initialPly: 6, solution: ['h5f7'] }, game: {} },
    { puzzle: { id: 'illegal', initialPly: 6, solution: ['a1a1'] }, game: { pgn } }
  ];
  assert.deepEqual(normalizePublicWoodpeckerPuzzles(puzzles), []);
  assert.deepEqual(normalizePublicWoodpeckerPuzzles('not-an-array'), []);
});

test('playerOnly option keeps only the identified player moves when username matches White or Black', () => {
  const item = {
    id: 9,
    title: '1qschool1 vs Opponent',
    sourceKey: 'key-9',
    username: '1qschool1',
    review: {
      headers: { White: '1qschool1', Black: 'Opponent' },
      records: [
        record(0, { color: 'w', classification: { type: 'blunder' } }),
        record(1, { color: 'b', classification: { type: 'blunder' } }),
        record(2, { color: 'w', classification: { type: 'mistake' } })
      ]
    }
  };
  const bothSides = trainingCandidates([item], 'critical');
  assert.deepEqual(bothSides.map((c) => c.ply), [0, 1, 2]);
  const mineOnly = trainingCandidates([item], 'critical', { playerOnly: true });
  assert.deepEqual(mineOnly.map((c) => c.ply), [0, 2]);
});

test('Blunder Repeat scheduler promotes first-try solves, resets misses to box 0, and orders due/fresh/missed correctly', () => {
  const t0 = 1_700_000_000_000;
  let store = {};
  store = recordBlunderRepeat(store, '1-2', true, { firstTry: true, now: t0 });
  assert.equal(store['1-2'].box, 1);
  assert.equal(store['1-2'].lastOutcome, 'solved');
  assert.ok(store['1-2'].dueAt > t0);

  store = recordBlunderRepeat(store, '1-2', true, { firstTry: true, now: t0 + 1000 });
  assert.equal(store['1-2'].box, 2);

  store = recordBlunderRepeat(store, '1-4', false, { firstTry: false, now: t0 });
  assert.equal(store['1-4'].box, 0);
  assert.equal(store['1-4'].dueAt, t0);
  assert.equal(store['1-4'].lapses, 1);
  assert.equal(store['1-4'].lastOutcome, 'missed');

  const candidates = [
    { puzzleKey: '1-2', classification: { winDrop: 25 } },
    { puzzleKey: '1-4', classification: { winDrop: 12 } },
    { puzzleKey: '1-6', classification: { winDrop: 30 } }
  ];
  const summary = blunderRepeatSummary(candidates, store, t0 + 1000);
  assert.equal(summary.total, 3);
  assert.equal(summary.due, 1);
  assert.equal(summary.fresh, 1);
  assert.equal(summary.missed, 1);
  assert.equal(summary.scheduled, 1);

  const dueOrder = orderBlunderRepeatCandidates(candidates, store, { filter: 'due', now: t0 + 1000 });
  assert.deepEqual(dueOrder.map((c) => c.puzzleKey), ['1-4', '1-6']);

  const missedOrder = orderBlunderRepeatCandidates(candidates, store, { filter: 'missed', now: t0 + 1000 });
  assert.deepEqual(missedOrder.map((c) => c.puzzleKey), ['1-4']);

  const allOrder = orderBlunderRepeatCandidates(candidates, store, { filter: 'all', now: t0 + 1000 });
  assert.deepEqual(allOrder.map((c) => c.puzzleKey), ['1-4', '1-6', '1-2']);

  assert.equal(blunderRepeatIntervalLabel(0), 'right away');
  assert.equal(blunderRepeatIntervalLabel(10 * 60 * 1000), '10 minutes');
  assert.equal(blunderRepeatIntervalLabel(24 * 60 * 60 * 1000), '1 day');
});
