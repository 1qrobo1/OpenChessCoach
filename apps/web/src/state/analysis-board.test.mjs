import test from 'node:test';
import assert from 'node:assert/strict';
import {
  START_FEN,
  CLASSIFIER_OPTIONS,
  buildLinePreview,
  normalizeEngineLines,
  classifyAnalysisMove,
  applyMoveToHistory,
  parseAnalysisInput,
  groupMovesIntoRows,
  summarizeClassifications
} from './analysis-board.js';

test('buildLinePreview translates UCI PV into sequential board FENs and SAN prefixes', () => {
  const steps = buildLinePreview(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6']);
  assert.equal(steps.length, 4);
  assert.equal(steps[0].san, 'e4');
  assert.equal(steps[0].prefix, '1.');
  assert.equal(steps[1].san, 'e5');
  assert.equal(steps[1].prefix, '');
  assert.equal(steps[2].san, 'Nf3');
  assert.equal(steps[2].prefix, '2.');
  assert.equal(steps[3].san, 'Nc6');
  assert.notEqual(steps[3].fenAfter, START_FEN);

  // Starting from Black to move prefixes first step with "1..."
  const blackSteps = buildLinePreview(steps[0].fenAfter, ['c7c5', 'g1f3']);
  assert.equal(blackSteps[0].prefix, '1...');
  assert.equal(blackSteps[0].san, 'c5');
  assert.equal(blackSteps[1].prefix, '2.');
});

test('normalizeEngineLines extracts top 3 deduplicated lines with scores and preview steps', () => {
  const lines = normalizeEngineLines(START_FEN, {
    depth: 18,
    alternatives: [
      { rank: 1, rawCp: 32, bestMoveUci: 'e2e4', pv: ['e2e4', 'e7e5', 'g1f3'] },
      { rank: 2, rawCp: 24, bestMoveUci: 'd2d4', pv: ['d2d4', 'd7d5', 'c2c4'] },
      { rank: 3, rawCp: 18, bestMoveUci: 'g1f3', pv: ['g1f3', 'd7d5', 'd2d4'] },
      { rank: 4, rawCp: 10, bestMoveUci: 'c2c4', pv: ['c2c4', 'e7e5'] }
    ]
  }, 3);

  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map((l) => l.rank), [1, 2, 3]);
  assert.deepEqual(lines.map((l) => l.bestMoveSan), ['e4', 'd4', 'Nf3']);
  assert.equal(lines[0].score, '+0.32');
  assert.equal(lines[0].steps.length, 3);
});

test('classifyAnalysisMove classifies played moves and reflects rating-adaptive Elo with only one active classifier', () => {
  assert.deepEqual(CLASSIFIER_OPTIONS.map((opt) => opt.value), ['chesscom']);
  const fenBefore = START_FEN;
  const fenAfter = 'rnbqkbnr/pppppppp/8/8/8/3P4/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
  const moves = Array.from({ length: 14 }, (_, idx) => ({
    ply: idx + 1,
    moveNumber: Math.floor(idx / 2) + 1,
    color: idx % 2 === 0 ? 'w' : 'b',
    uci: 'd2d3',
    san: 'd3',
    from: 'd2',
    to: 'd3',
    captured: false,
    fenBefore,
    fenAfter
  }));

  const beforeEval = { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [{ bestMoveUci: 'e2e4', rawCp: 0 }] };
  const afterEval = { rawCp: -65, bestMoveUci: 'd7d5', alternatives: [] };

  const beginner = classifyAnalysisMove({
    moves,
    moveIndex: 13,
    beforeEval,
    afterEval,
    profile: 'chesscom',
    playerElo: 600
  });
  const master = classifyAnalysisMove({
    moves,
    moveIndex: 13,
    beforeEval,
    afterEval,
    profile: 'chesscom',
    playerElo: 2400
  });

  // Move index 13 is Black; let's test index 12 (White) where -65 is a White drop.
  const whiteBeginner = classifyAnalysisMove({
    moves,
    moveIndex: 12,
    beforeEval,
    afterEval,
    profile: 'chesscom',
    playerElo: 600
  });
  const whiteMaster = classifyAnalysisMove({
    moves,
    moveIndex: 12,
    beforeEval,
    afterEval,
    profile: 'chesscom',
    playerElo: 2400
  });

  assert.equal(whiteBeginner.type, 'good');
  assert.equal(whiteMaster.type, 'inaccuracy');
  assert.equal(whiteBeginner.bestMoveSan, 'e4');
  assert.equal(whiteMaster.ratingPolicy?.tier, 'master');
  assert.ok(beginner && master);
});

test('applyMoveToHistory, parseAnalysisInput, groupMovesIntoRows, and summarizeClassifications work end-to-end', () => {
  const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const step1 = applyMoveToHistory({
    moves: [],
    currentPly: -1,
    move: { from: 'e2', to: 'e4', san: 'e4', color: 'w' },
    fenBefore: START_FEN,
    fenAfter: afterE4
  });
  assert.equal(step1.moves.length, 1);
  assert.equal(step1.currentPly, 0);
  assert.equal(step1.entry.uci, 'e2e4');

  const pgnParsed = parseAnalysisInput('1. e4 e5 2. Nf3 Nc6 *');
  assert.equal(pgnParsed.ok, true);
  assert.equal(pgnParsed.moves.length, 4);
  assert.equal(groupMovesIntoRows(pgnParsed.moves).length, 2);

  const fenParsed = parseAnalysisInput('6k1/5ppp/8/8/8/3Q4/5PPP/4R1K1 w - - 0 24');
  assert.equal(fenParsed.ok, true);
  assert.equal(fenParsed.kind, 'fen');

  assert.equal(parseAnalysisInput('').ok, false);
  assert.equal(parseAnalysisInput('not a valid fen or pgn 12345').ok, false);

  const summary = summarizeClassifications([
    { classification: { type: 'best' } },
    { classification: { type: 'good' } },
    { classification: { type: 'good' } },
    { classification: null }
  ]);
  assert.equal(summary.classified, 3);
  assert.equal(summary.counts.good, 2);
  assert.equal(summary.counts.best, 1);
});
