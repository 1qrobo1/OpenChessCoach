import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countFenPieces,
  isSpecialChessMove,
  shouldAnimatePositionChange,
  shouldResizeBoard
} from './board-sync.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

test('countFenPieces counts exact piece count from FEN placement', () => {
  assert.equal(countFenPieces(START_FEN), 32);
  assert.equal(countFenPieces('4k3/8/8/8/8/8/8/4K2R w K - 0 1'), 3);
  assert.equal(countFenPieces('8/8/8/8/8/8/8/8 w - - 0 1'), 0);
});

test('isSpecialChessMove detects castling, en passant, and promotion only', () => {
  assert.equal(isSpecialChessMove({ flags: 'n' }), false);
  assert.equal(isSpecialChessMove({ flags: 'c' }), false);
  assert.equal(isSpecialChessMove({ flags: 'k' }), true);
  assert.equal(isSpecialChessMove({ flags: 'q' }), true);
  assert.equal(isSpecialChessMove({ flags: 'e' }), true);
  assert.equal(isSpecialChessMove({ flags: 'np', promotion: 'q' }), true);
});

test('shouldAnimatePositionChange animates single-move steps and respects reduceMotion', () => {
  assert.equal(shouldAnimatePositionChange({ prevFen: START_FEN, nextFen: AFTER_E4 }), true);
  assert.equal(shouldAnimatePositionChange({ prevFen: AFTER_E4, nextFen: START_FEN }), true);
  assert.equal(shouldAnimatePositionChange({ prevFen: START_FEN, nextFen: AFTER_E4_E5 }), false);
  assert.equal(shouldAnimatePositionChange({ prevFen: START_FEN, nextFen: AFTER_E4, reduceMotion: true }), false);
  assert.equal(shouldAnimatePositionChange({ prevFen: START_FEN, nextFen: START_FEN, timelineChanged: true }), false);
});

test('shouldResizeBoard blocks 0px collapse and <2px jitter', () => {
  assert.equal(shouldResizeBoard({ prevWidth: 520, nextWidth: 0 }), false);
  assert.equal(shouldResizeBoard({ prevWidth: 520, nextWidth: 521 }), false);
  assert.equal(shouldResizeBoard({ prevWidth: 520, nextWidth: 520 }), false);
  assert.equal(shouldResizeBoard({ prevWidth: 520, nextWidth: 518 }), true);
  assert.equal(shouldResizeBoard({ prevWidth: 0, nextWidth: 360 }), true);
});
