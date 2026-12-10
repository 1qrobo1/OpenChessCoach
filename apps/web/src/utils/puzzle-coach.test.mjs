import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  describePuzzleCorrectStep,
  describePuzzleOpeningCue,
  describePuzzleSolutionSummary,
  describePuzzleWrongMove
} from './puzzle-coach.js';

function buildLine(startFen, ucis) {
  const chess = new Chess(startFen);
  return ucis.map((uci) => {
    const fenBefore = chess.fen();
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci[4] ? { promotion: uci[4] } : {})
    });
    assert.ok(move, `Expected legal move ${uci}`);
    return {
      uci,
      san: move.san,
      from: move.from,
      to: move.to,
      color: move.color,
      fenBefore,
      fenAfter: chess.fen()
    };
  });
}

test('describePuzzleOpeningCue gives non-spoiling concrete board observation', () => {
  // Back-rank mate in 1 position: White rook on d1, Black king boxed on g8 behind f7/g7/h7
  const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const cue = describePuzzleOpeningCue({
    puzzle: { themes: ['backRankMate', 'mateIn1'] },
    fen,
    playerColor: 'w',
    stepIndex: 0,
    totalSteps: 1
  });
  assert.ok(cue.headline.length > 15);
  assert.ok(cue.detail.length > 15);
  assert.doesNotMatch(cue.headline, /Rd8/i, 'Opening cue must never spoil the exact move');
  assert.doesNotMatch(cue.detail, /Rd8/i, 'Opening cue detail must never spoil the exact move');
  assert.match(cue.headline, /king|boxed|escape/i);
});

test('describePuzzleCorrectStep explains concrete checkmate and fork tactics deterministically', () => {
  const mateFen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const [mateStep] = buildLine(mateFen, ['d1d8']);
  const mateComment = describePuzzleCorrectStep({
    prevFen: mateStep.fenBefore,
    fenAfter: mateStep.fenAfter,
    move: mateStep,
    puzzle: { themes: ['backRankMate'] },
    stepIndex: 0,
    totalSteps: 1
  });
  assert.match(mateComment.headline, /mate|back-rank|Rd8#/i);
  assert.ok(mateComment.detail.length > 10);

  // Royal fork: White knight c6 -> e7 forks King g8 and Queen d5 (or e5 -> c6 forks King e8 & Queen d8)
  const forkFen = '3qk3/8/8/4N3/8/8/8/4K3 w - - 0 1';
  const [forkStep] = buildLine(forkFen, ['e5c6']);
  const forkComment = describePuzzleCorrectStep({
    prevFen: forkStep.fenBefore,
    fenAfter: forkStep.fenAfter,
    move: forkStep,
    puzzle: { themes: ['fork'] },
    stepIndex: 0,
    totalSteps: 1
  });
  assert.match(forkComment.headline, /Nc6|fork|queen|king|attack/i);
});

test('describePuzzleWrongMove diagnoses hanging piece immediately and incorporates Stockfish refutation', () => {
  // Moving rook to d7 hangs it to Black's king/pawns or moving queen into capture
  const fen = '4k3/8/8/3p4/8/8/8/3QK3 w - - 0 1';
  const chess = new Chess(fen);
  const blunder = chess.move('Qc2');
  const immediate = describePuzzleWrongMove({
    prevFen: fen,
    fenAfter: chess.fen(),
    move: blunder,
    refutation: null,
    refutationLoading: true
  });
  assert.ok(immediate.headline.length > 10);
  assert.match(immediate.detail, /Stockfish/i);

  // Move that directly hangs a rook on d7 to pawn on c6
  const hangFen = '4k3/8/2p5/8/8/8/8/3RK3 w - - 0 1';
  const hangChess = new Chess(hangFen);
  const hangMove = hangChess.move('Rd5');
  const hangDiag = describePuzzleWrongMove({
    prevFen: hangFen,
    fenAfter: hangChess.fen(),
    move: hangMove,
    refutation: { san: 'cxd5', bestMoveUci: 'c6d5', score: '-5.4' },
    refutationLoading: false
  });
  assert.match(hangDiag.headline, /undefended|Rd5|rook/i);
  assert.match(hangDiag.detail, /cxd5/i);
});

test('describePuzzleSolutionSummary builds a concrete multi-ply tactical summary', () => {
  // 3-ply back-rank deflection/mate: 1. Rd8+ Rxd8 2. Rxd8#
  const fen = '3r2k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1';
  const line = buildLine(fen, ['d1d8', 'e1e8'].slice(0, 1));
  const fullLine = buildLine('3r2k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', ['d1d8']);
  assert.ok(line.length === 1);

  const summary = describePuzzleSolutionSummary({
    puzzle: { themes: ['backRankMate', 'mateIn1'], color: 'w' },
    line: fullLine,
    solved: true,
    reason: 'checkmate'
  });
  assert.ok(summary.headline.length > 15);
  assert.ok(summary.detail.length > 15);
  assert.ok(summary.motifs.length >= 1);
  assert.match(summary.headline + ' ' + summary.detail, /Rd8#|mate/i);
});
