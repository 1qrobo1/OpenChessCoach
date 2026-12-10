import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  FORK_MESSAGE,
  MATE_THREAT_MESSAGE,
  MATERIAL_LOSS_MESSAGE,
  analyzeTacticalThreat,
  formatTopEngineLine,
  getThreatArrowUci,
  isProgressiveDisclosureMove
} from './tactical-threat.js';

function makeRecord(fenBefore, playedSan, extra = {}) {
  const chess = new Chess(fenBefore);
  const move = chess.move(playedSan);
  assert.ok(move, `Expected legal move ${playedSan}`);
  return {
    ply: extra.ply || 8,
    moveNumber: extra.moveNumber || 4,
    color: move.color,
    san: move.san,
    uci: `${move.from}${move.to}${move.promotion || ''}`,
    prevFen: fenBefore,
    fen: chess.fen(),
    engineBefore: extra.engineBefore || { rawCp: 20, score: '+0.2' },
    engineAfter: extra.engineAfter || { rawCp: -350, score: '-3.5' },
    classification: extra.classification || { type: 'blunder', winDrop: 30 }
  };
}

test('isProgressiveDisclosureMove matches only mistake, miss, and blunder', () => {
  assert.equal(isProgressiveDisclosureMove({ classification: { type: 'mistake' } }), true);
  assert.equal(isProgressiveDisclosureMove({ classification: { type: 'miss' } }), true);
  assert.equal(isProgressiveDisclosureMove({ classification: { type: 'blunder' } }), true);
  assert.equal(isProgressiveDisclosureMove({ classification: { type: 'inaccuracy' } }), false);
  assert.equal(isProgressiveDisclosureMove({ classification: { type: 'best' } }), false);
  assert.equal(isProgressiveDisclosureMove({ classification: { type: 'brilliant' } }), false);
  assert.equal(isProgressiveDisclosureMove(null), false);
});

test('detects knight fork threat and returns opponent punishing PV arrow', () => {
  // White plays Be2 allowing Black Nc2+ forking King on e1 and Rook on a1
  const fenBefore = '4k3/8/8/8/1n6/8/5PPP/R3KB2 w - - 0 1';
  const record = makeRecord(fenBefore, 'Be2', {
    classification: { type: 'blunder', winDrop: 35, bestMove: 'Rc1', bestMoveUci: 'a1c1' },
    engineBefore: { rawCp: 40, score: '+0.4', bestMoveUci: 'a1c1', pv: ['a1c1', 'b4d5'] },
    engineAfter: { rawCp: -460, score: '-4.6', bestMoveUci: 'b4c2', pv: ['b4c2', 'e1d2', 'c2a1'] }
  });

  const threat = analyzeTacticalThreat(record);
  assert.equal(threat.category, 'fork');
  assert.equal(threat.message, FORK_MESSAGE);
  assert.equal(threat.threatMoveUci, 'b4c2');
  assert.equal(threat.threatMoveSan, 'Nc2+');

  // Threat arrow mounts while best move is hidden, and immediately clears once revealed
  assert.equal(getThreatArrowUci(record, { bestMoveRevealed: false }), 'b4c2');
  assert.equal(getThreatArrowUci(record, { bestMoveRevealed: true }), null);
  assert.equal(getThreatArrowUci(record, { suppressed: true }), null);

  // Top line formats cleanly in SAN only when revealed
  assert.equal(formatTopEngineLine(record, 'Rc1'), '1. Rc1 Nd5');
});

test('detects material loss when blunder hangs a piece to opponent PV capture', () => {
  const fenBefore = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 2';
  const record = makeRecord(fenBefore, 'Ng5', {
    classification: { type: 'blunder', winDrop: 29, bestMove: 'Nc3', bestMoveUci: 'b1c3' },
    engineBefore: { rawCp: 25, score: '+0.3', bestMoveUci: 'b1c3', pv: ['b1c3', 'g8f6'] },
    engineAfter: { rawCp: -320, score: '-3.2', bestMoveUci: 'd8g5', pv: ['d8g5', 'd2d3', 'g5g2'] }
  });

  const threat = analyzeTacticalThreat(record);
  assert.equal(threat.category, 'material');
  assert.equal(threat.message, MATERIAL_LOSS_MESSAGE);
  assert.equal(threat.threatMoveUci, 'd8g5');
  assert.equal(getThreatArrowUci(record), 'd8g5');
});

test('detects forced checkmate threat when eval drops into mate against blunderer', () => {
  const fenBefore = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  const record = makeRecord(fenBefore, 'g4', {
    classification: { type: 'blunder', winDrop: 49, bestMove: 'e4', bestMoveUci: 'e2e4' },
    engineBefore: { rawCp: -70, score: '-0.7', bestMoveUci: 'e2e4' },
    engineAfter: { rawCp: -9900, score: '#M-1', mate: -1, bestMoveUci: 'd8h4', pv: ['d8h4'] }
  });

  const threat = analyzeTacticalThreat(record);
  assert.equal(threat.category, 'mate');
  assert.equal(threat.message, MATE_THREAT_MESSAGE);
  assert.equal(threat.threatMoveUci, 'd8h4');
  assert.equal(getThreatArrowUci(record), 'd8h4');
});

test('returns null threat arrow on good or book moves', () => {
  const fenBefore = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const record = makeRecord(fenBefore, 'e4', {
    classification: { type: 'book', winDrop: 0 },
    engineAfter: { rawCp: 20, score: '+0.2', pv: ['e7e5'] }
  });

  assert.equal(analyzeTacticalThreat(record), null);
  assert.equal(getThreatArrowUci(record), null);
});
