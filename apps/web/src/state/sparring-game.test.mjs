import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  buildSparringPgn,
  computeMaterialBalance,
  computeTakebackState,
  resolvePlayerColor
} from './sparring-game.js';

test('resolvePlayerColor respects explicit sides and resolves random deterministically', () => {
  assert.equal(resolvePlayerColor('w', 5), 'w');
  assert.equal(resolvePlayerColor('b', 2), 'b');
  assert.equal(resolvePlayerColor('random', 0), 'w');
  assert.equal(resolvePlayerColor('random', 1), 'b');
  assert.equal(resolvePlayerColor('random', 2), 'w');
});

test('computeMaterialBalance tracks captured pieces and net material advantage', () => {
  const start = computeMaterialBalance();
  assert.deepEqual(start.capturedByWhite, []);
  assert.deepEqual(start.capturedByBlack, []);
  assert.equal(start.whiteAdvantage, 0);
  assert.equal(start.blackAdvantage, 0);

  // White captured Black's queen and one pawn; Black captured one white knight
  const chess = new Chess();
  chess.remove('d8');
  chess.remove('e7');
  chess.remove('b1');
  const balance = computeMaterialBalance(chess.fen());
  assert.deepEqual(balance.capturedByWhite, ['q', 'p']);
  assert.deepEqual(balance.capturedByBlack, ['n']);
  assert.equal(balance.whiteAdvantage, 7);
  assert.equal(balance.blackAdvantage, 0);
});

test('computeTakebackState rewinds player move + bot reply and trims future chat', () => {
  const chess = new Chess();
  const m1 = chess.move('e4');
  const f1 = chess.fen();
  const m2 = chess.move('c5');
  const f2 = chess.fen();
  const m3 = chess.move('Nf3');
  const f3 = chess.fen();
  const m4 = chess.move('d6');
  const f4 = chess.fen();

  const history = [
    { fen: f1, from: m1.from, to: m1.to, color: 'w' },
    { fen: f2, from: m2.from, to: m2.to, color: 'b' },
    { fen: f3, from: m3.from, to: m3.to, color: 'w' },
    { fen: f4, from: m4.from, to: m4.to, color: 'b' }
  ];
  const talk = [
    { id: 'c2', ply: 2, text: 'Opening reply' },
    { id: 'c4', ply: 4, text: 'Follow-up reply' }
  ];

  const undone = computeTakebackState({ history, talk, playerColor: 'w' });
  assert.equal(undone.canTakeback, true);
  assert.equal(undone.history.length, 2);
  assert.equal(undone.fen, f2);
  assert.equal(undone.talk.length, 1);
  assert.equal(undone.talk[0].ply, 2);

  // When playing Black and only White has played move 1, takeback is false
  const blackBeforeFirstMove = computeTakebackState({
    history: [history[0]],
    talk: [{ id: 'c1', ply: 1, text: 'Maia opens' }],
    playerColor: 'b'
  });
  assert.equal(blackBeforeFirstMove.canTakeback, false);
});

test('buildSparringPgn outputs valid PGN with headers and result for handoff', () => {
  const chess = new Chess();
  const moves = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'];
  const history = moves.map((san) => {
    const played = chess.move(san);
    return { fen: chess.fen(), from: played.from, to: played.to, color: played.color };
  });

  const pgn = buildSparringPgn({
    history,
    playerColor: 'w',
    persona: { name: 'Maia 1100', elo: 1100 }
  });

  assert.match(pgn, /\[White "You"\]/);
  assert.match(pgn, /\[Black "Maia 1100"\]/);
  assert.match(pgn, /\[BlackElo "1100"\]/);
  assert.match(pgn, /\[Result "1-0"\]/);
  assert.match(pgn, /Qxf7#/);
});
