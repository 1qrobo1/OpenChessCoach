// Unit tests for the report-card → training handoff.
//
// The handoff is the only place that decides whether a stored position can be
// drilled, so these tests pin the three rules: the FEN must load, the side to
// move must be the player who moved, and the stored recommendation must be legal
// in that position.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildReportPracticeCandidate,
  buildReportPracticeQueue,
  clearReportPracticeQueue,
  peekReportPracticeQueue,
  setReportPracticeQueue,
  UCI_PATTERN
} from '../src/state/report-practice.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const evidence = (overrides = {}) => ({
  gameKey: '1q-0002',
  ply: 1,
  moveNumber: 1,
  san: 'a3',
  playerColor: 'w',
  fen: START_FEN,
  engineBestMove: 'e2e4',
  classification: 'blunder',
  winPctLoss: 42.5,
  opponent: 'decenta',
  date: '2025-02-05',
  timeControl: '300+0',
  ...overrides
});

test('a legal stored position and recommendation become a drillable candidate', () => {
  const result = buildReportPracticeCandidate(evidence());
  assert.equal(result.ok, true, result.reason);
  const candidate = result.candidate;
  assert.equal(candidate.prevFen, START_FEN);
  assert.equal(candidate.answerUci, 'e2e4');
  assert.equal(candidate.color, 'w', 'side to move comes from the FEN');
  assert.equal(candidate.puzzleKey, 'report-1q-0002-1');
  assert.match(candidate.source, /^Report card · vs decenta · 2025-02-05$/);
  // The played move is preserved as context, never as the answer.
  assert.equal(candidate.provenance.playedSan, 'a3');
  assert.equal(candidate.provenance.bestMoveUci, 'e2e4');
  assert.equal(candidate.classification.bestMove, undefined, 'no invented SAN answer');
});

test('a missing recommendation is unavailable, not guessed', () => {
  const result = buildReportPracticeCandidate(evidence({ engineBestMove: null }));
  assert.equal(result.ok, false);
  assert.match(result.reason, /no stored engine recommendation/i);
});

test('an illegal recommendation is refused instead of drilled', () => {
  const result = buildReportPracticeCandidate(evidence({ engineBestMove: 'e2e5' }));
  assert.equal(result.ok, false);
  assert.match(result.reason, /not legal in this position/i);
});

test('a side-to-move mismatch is refused', () => {
  const result = buildReportPracticeCandidate(evidence({ playerColor: 'b' }));
  assert.equal(result.ok, false);
  assert.match(result.reason, /side to move/i);
});

test('a broken FEN is refused', () => {
  const result = buildReportPracticeCandidate(evidence({ fen: 'not-a-fen' }));
  assert.equal(result.ok, false);
  assert.match(result.reason, /not a legal position/i);
});

test('queue keeps the clicked position first, dedupes, and reports rejections', () => {
  const queue = buildReportPracticeQueue([
    evidence({ ply: 3, moveNumber: 2, fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', engineBestMove: 'e7e5', playerColor: 'b' }),
    evidence({ ply: 1 }),
    evidence({ ply: 1 }),
    evidence({ ply: 9, engineBestMove: 'zzzz' })
  ], { preferredKey: 'report-1q-0002-1' });

  assert.equal(queue.ok, true);
  assert.equal(queue.positions.length, 2);
  assert.equal(queue.positions[0].puzzleKey, 'report-1q-0002-1', 'clicked position leads the session');
  assert.equal(queue.rejected.length, 1);
  // 'zzzz' is not a move string at all, so it fails the format guard first.
  assert.match(queue.rejected[0].reason, /no stored engine recommendation/i);
});

test('an entirely undrillable set reports one reason and queues nothing', () => {
  const queue = buildReportPracticeQueue([evidence({ engineBestMove: null })]);
  assert.equal(queue.ok, false);
  assert.equal(queue.positions.length, 0);
  assert.match(queue.reason, /no stored engine recommendation/i);
});

test('the queue is session state that is peeked, not consumed', () => {
  clearReportPracticeQueue();
  assert.deepEqual(peekReportPracticeQueue(), []);
  const { candidate } = buildReportPracticeCandidate(evidence());
  setReportPracticeQueue([candidate]);
  assert.equal(peekReportPracticeQueue().length, 1);
  assert.equal(peekReportPracticeQueue().length, 1, 'peek is repeatable so returning resumes the set');
  clearReportPracticeQueue();
  assert.deepEqual(peekReportPracticeQueue(), []);
});

test('the UCI guard rejects anything that is not a move', () => {
  assert.equal(UCI_PATTERN.test('e2e4'), true);
  assert.equal(UCI_PATTERN.test('e7e8q'), true);
  assert.equal(UCI_PATTERN.test('O-O'), false);
  assert.equal(UCI_PATTERN.test(''), false);
});
