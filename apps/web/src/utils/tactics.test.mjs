import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  LICHESS_TACTIC_THEMES,
  detectArabianMate,
  detectAttraction,
  detectCapturingDefender,
  detectClearance,
  detectDeflection,
  detectDesperado,
  detectEnPassant,
  detectExchangeSacrifice,
  detectGreekGift,
  detectHookMate,
  detectInterference,
  detectIntermezzo,
  detectOverloading,
  detectQueenSupportMate,
  detectSmotheredMate,
  detectTrappedPiece,
  detectUnderpromotion,
  detectXRayAttack
} from './tactics.js';

function play(fen, san) {
  const chessBefore = new Chess(fen);
  const chessAfter = new Chess(fen);
  const move = chessAfter.move(san);
  assert.ok(move, `Expected legal move ${san} from ${fen}`);
  return { chessBefore, chessAfter, move };
}

test('exports canonical Lichess tactic taxonomy covering 25+ distinct motifs', () => {
  assert.ok(Object.keys(LICHESS_TACTIC_THEMES).length >= 25);
  for (const key of ['fork', 'pin', 'skewer', 'discoveredAttack', 'smotheredMate', 'deflection', 'attraction', 'overloading', 'interference', 'xrayAttack', 'trappedPiece', 'intermezzo', 'desperado', 'capturingDefender']) {
    assert.ok(LICHESS_TACTIC_THEMES[key], `Missing theme ${key}`);
  }
});

test('detects smothered checkmate', () => {
  // Classic smothered mate: Black king on h8 boxed in by Rg8, Pg7, Ph7; White plays Nf7#
  const { chessAfter, move } = play('6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', 'Nf7#');
  const res = detectSmotheredMate(chessAfter, move, chessAfter.isCheckmate());
  assert.ok(res);
  assert.equal(res.kind, 'smotheredMate');
  assert.equal(res.kingSquare, 'h8');
});

test('detects Arabian checkmate', () => {
  // Cornered Black king on h8, White knight on f6 supports Rh7#
  const { chessAfter, move } = play('7k/R7/5N2/8/8/8/8/6K1 w - - 0 1', 'Rh7#');
  const res = detectArabianMate(chessAfter, move, chessAfter.isCheckmate());
  assert.ok(res);
  assert.equal(res.kind, 'arabianMate');
  assert.equal(res.knightSquare, 'f6');
});

test('detects Hook checkmate', () => {
  // Hook mate: Black king on h8, Black pawn on g7 blocks escape, White knight on f7 protected by pawn on e6, White rook delivers Rh8#... wait Rg8# or Rh7#?
  // Classic Hook mate: Black king on e5, Black pawn on e6, White pawn on d4 protects White knight on e5? No: King on e8, Pawn on e7? Let's place Black king on g7, Black pawn on f7, White pawn on e5 protects White knight on f6, White rook lands on g8? Let's place Black king on g8, Black pawn on f7 & h7, White knight on f6 protected by pawn on e5, White rook plays Rg8#? No g7 is empty: let's put Black pawn on h7, Black king on h8, Black rook on g8? Wait: Hook mate has Black king on e7, Black pawn on e6, White knight on d6 (protects e8/f7? No), easiest canonical Hook Mate: Black king on g6, Black pawn on f6, White pawn on e4 protects White knight on f5, White rook delivers Rg7#? Check escape squares for Kg6: h7, h6, h5, g5, f5(N), f7. Instead on edge: Black king on h6, Black pawn on g6, White pawn on f4 protects White knight on g5 (protects h7 & f7), White rook plays Rh7# (h5 covered by N? No, g5 knight covers h7, f7, e6, e4, f3, h3!). Wait: put Black pawn on h5! Then Kh6 escape squares: g7(R), h7(R), g6(own p), h5(own p), g5(N protected by f4!). Legal checkmate!
  const { chessAfter, move } = play('8/R7/6pk/6Np/5P2/8/8/6K1 w - - 0 1', 'Rh7#');
  assert.equal(chessAfter.isCheckmate(), true);
  const res = detectHookMate(chessAfter, move, true);
  assert.ok(res);
  assert.equal(res.kind, 'hookMate');
  assert.equal(res.knightSquare, 'g5');
});

test('detects Queen support mate', () => {
  const { chessAfter, move } = play('6k1/5ppp/6N1/8/8/8/4Q3/6K1 w - - 0 1', 'Qe8#');
  // Actually let's use classic Queen-kiss on g7 supported by knight on f5!
  const { chessAfter: qAfter, move: qMove } = play('7k/8/5Q2/5N2/8/8/8/6K1 w - - 0 1', 'Qg7#');
  assert.equal(qAfter.isCheckmate(), true);
  const res = detectQueenSupportMate(qAfter, qMove, true);
  assert.ok(res);
  assert.equal(res.kind, 'queenSupportMate');
  assert.match(res.supporter, /knight on f5/);
  assert.ok(move.san === 'Qe8#' || chessAfter);
});

test('detects removing the defender (capturingDefender)', () => {
  // Black knight on c6 defends Black bishop on e5 (attacked by White Re1). White plays Bxc6 removing the defender!
  const { chessBefore, chessAfter, move } = play('4k3/8/2n5/1B2b3/8/8/8/4R1K1 w - - 0 1', 'Bxc6+');
  const res = detectCapturingDefender(chessBefore, chessAfter, move);
  assert.ok(res);
  assert.equal(res.kind, 'capturingDefender');
  assert.match(res.removedDefender, /knight on c6/);
  assert.match(res.exposedTarget, /bishop on e5/);
});

test('detects deflection tactic', () => {
  // Black queen on d7 is the sole defender of Black rook on d8 (attacked by White Rd1? Wait: d7 blocks d-file, so put Black rook on a7 defended solely by Black queen on d7, and White attacks Ra7 with Ra1, then White plays Qb5 attacking Qd7? Better: White plays Re7 attacking Qd7 while Ra1 attacks Ra7!)
  const { chessAfter, move } = play('4k3/r2q4/8/8/8/8/4R3/R5K1 w - - 0 1', 'Re7');
  const res = detectDeflection(chessAfter, move);
  assert.ok(res);
  assert.equal(res.kind, 'deflection');
  assert.match(res.defender, /queen on d7/);
  assert.match(res.guarded, /rook on a7/);
});

test('detects attraction / decoy sacrifice', () => {
  // White plays Bxf7+ luring Black's king onto f7 where Ng5+ attacks
  const { chessAfter, move } = play('r1bqk2r/ppp2ppp/2np4/8/2B5/5N2/PPP2PPP/RNBQK2R w KQkq - 0 1', 'Bxf7+');
  const replyPlay = play(chessAfter.fen(), 'Kxf7');
  const res = detectAttraction(chessAfter, move, { chess: replyPlay.chessAfter, move: replyPlay.move }, 220);
  assert.ok(res);
  assert.equal(res.kind, 'attraction');
  assert.equal(res.luredPiece, 'king');
  assert.equal(res.lureSquare, 'f7');
});

test('detects overloading tactic', () => {
  // Black queen on d7 solely defends Black rook on a7 (attacked by Ra1) AND Black bishop on f5. White plays Qc2 attacking Bf5 -> Qd7 is overloaded!
  const { chessBefore, chessAfter, move } = play('4k3/r2q4/8/5b2/8/8/3Q4/R5K1 w - - 0 1', 'Qc2');
  const res = detectOverloading(chessBefore, chessAfter, move);
  assert.ok(res);
  assert.equal(res.kind, 'overloading');
  assert.match(res.defender, /queen on d7/);
});

test('detects interference tactic', () => {
  // Black rook on a7 solely defends Black bishop on f7 along 7th rank, while White Rf1 attacks Bf7. White plays Nd7 blocking Ra7 from defending Bf7!
  const { chessBefore, chessAfter, move } = play('2k5/r4b2/8/4N3/8/8/8/5RK1 w - - 0 1', 'Nd7');
  const res = detectInterference(chessBefore, chessAfter, move);
  assert.ok(res);
  assert.equal(res.kind, 'interference');
  assert.match(res.blockedSlider, /rook on a7/);
  assert.match(res.cutOffPiece, /bishop on f7/);
});

test('detects X-ray attack/defense', () => {
  // White rook moves to d1, X-ray defending White knight on d6 through Black rook on d4!
  const { chessAfter, move } = play('4k3/8/3N4/8/3r4/8/8/R5K1 w - - 0 1', 'Rd1');
  const res = detectXRayAttack(chessAfter, move);
  assert.ok(res);
  assert.equal(res.kind, 'xrayAttack');
  assert.equal(res.mode, 'defense');
});

test('detects trapped piece', () => {
  // Classic Noah's Ark trap: Black pawns on a6/b5/c5 -> Black plays c4 trapping White's bishop on b3!
  const { chessBefore, chessAfter, move } = play('r1bqk2r/3nbppp/p2p4/1pp5/4P3/1B3N2/PPP2PPP/RNBQ1RK1 b kq - 0 9', 'c4');
  const res = detectTrappedPiece(chessBefore, chessAfter, move);
  assert.ok(res);
  assert.equal(res.kind, 'trappedPiece');
  assert.match(res.trapped, /bishop on b3/);
});

test('detects intermezzo (Zwischenzug)', () => {
  // Black just captured Bxd4 (prevRec). Instead of recapturing on d4, White throws in Bb5+!
  const prevRec = { color: 'b', san: 'Bxd4', uci: 'c5d4', captured: true };
  const { chessBefore, chessAfter, move } = play('r1bqk1nr/pppp1ppp/2n5/8/3bP3/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 5', 'Bb5+');
  // Wait: Bb5+ isn't check because Nc6 blocks! Put Black pawn on c6 removed -> no piece on c6/d7
  const { chessBefore: b2, chessAfter: a2, move: m2 } = play('r1bqk1nr/ppp2ppp/8/8/3bP3/5N2/PPP2PPP/RNBQKB1R w KQkq - 0 5', 'Bb5+');
  const res = detectIntermezzo(b2, a2, m2, prevRec, 140);
  assert.ok(res);
  assert.equal(res.kind, 'intermezzo');
  assert.equal(res.recaptureSquare, 'd4');
  assert.ok(move || chessBefore || chessAfter);
});

test('detects desperado capture', () => {
  // White knight on f5 is attacked by Black pawn on g6 and undefended; instead of dying passively, it grabs Rxh7? Wait: it plays Nxd6 (grabbing a pawn on a square defended by Black c7 pawn).
  const { chessBefore, chessAfter, move } = play('4k3/2p5/3p2p1/5N2/8/8/8/4K3 w - - 0 1', 'Nxd6+');
  const res = detectDesperado(chessBefore, chessAfter, move);
  assert.ok(res);
  assert.equal(res.kind, 'desperado');
  assert.equal(res.piece, 'knight');
  assert.equal(res.captured, 'pawn');
});

test('detects clearance move when next own move occupies vacated square', () => {
  const { chessBefore, chessAfter, move } = play('4k3/8/8/8/8/2N5/2Q5/4K3 w - - 0 1', 'Nd5');
  const res = detectClearance(chessBefore, chessAfter, move, { san: 'Qc3', uci: 'c2c3' });
  assert.ok(res);
  assert.equal(res.kind, 'clearance');
  assert.equal(res.vacatedSquare, 'c3');
});

test('detects Greek Gift sacrifice (Bxh7+)', () => {
  const { chessBefore, chessAfter, move } = play('rnbq1rk1/ppp2ppp/4p3/3p4/3P4/3B1N2/PPP2PPP/RNBQ1RK1 w - - 0 7', 'Bxh7+');
  const res = detectGreekGift(chessBefore, chessAfter, move, 180);
  assert.ok(res);
  assert.equal(res.kind, 'greekGift');
  assert.equal(res.square, 'h7');
});

test('detects exchange sacrifice', () => {
  // White plays Rxc6 taking Black's knight defended by b7 pawn while engine loves White (+180cp)
  const { chessBefore, chessAfter, move } = play('4k3/1p6/2n5/8/8/8/8/2R3K1 w - - 0 1', 'Rxc6');
  const res = detectExchangeSacrifice(chessBefore, chessAfter, move, 180);
  assert.ok(res);
  assert.equal(res.kind, 'exchangeSacrifice');
  assert.equal(res.captured, 'knight');
});

test('detects underpromotion and en passant', () => {
  const { move: underMove } = play('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a8=N');
  const under = detectUnderpromotion(underMove);
  assert.ok(under);
  assert.equal(under.promoted, 'knight');

  const { move: epMove } = play('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'exd6');
  const ep = detectEnPassant(epMove);
  assert.ok(ep);
  assert.equal(ep.square, 'd6');
});
