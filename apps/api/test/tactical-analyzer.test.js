const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const {
  FORK_MESSAGE,
  MATE_THREAT_MESSAGE,
  MATERIAL_LOSS_MESSAGE,
  analyzeRecordTacticalThreat
} = require('../src/tactical-analyzer');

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

test('API TacticalAnalyzer detects knight fork on blunder PV', () => {
  const fenBefore = '4k3/8/8/8/1n6/8/5PPP/R3KB2 w - - 0 1';
  const rec = makeRecord(fenBefore, 'Be2', {
    classification: { type: 'blunder', winDrop: 35, bestMove: 'Rc1', bestMoveUci: 'a1c1' },
    engineAfter: { rawCp: -460, score: '-4.6', bestMoveUci: 'b4c2', pv: ['b4c2', 'e1d2', 'c2a1'] }
  });
  const threat = analyzeRecordTacticalThreat(rec);
  assert.equal(threat.category, 'fork');
  assert.equal(threat.message, FORK_MESSAGE);
  assert.equal(threat.threatMoveUci, 'b4c2');
});

test('API TacticalAnalyzer detects material loss on hanging piece blunder', () => {
  const fenBefore = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 2';
  const rec = makeRecord(fenBefore, 'Ng5', {
    classification: { type: 'blunder', winDrop: 29, bestMove: 'Nc3', bestMoveUci: 'b1c3' },
    engineAfter: { rawCp: -320, score: '-3.2', bestMoveUci: 'd8g5', pv: ['d8g5', 'd2d3', 'g5g2'] }
  });
  const threat = analyzeRecordTacticalThreat(rec);
  assert.equal(threat.category, 'material');
  assert.equal(threat.message, MATERIAL_LOSS_MESSAGE);
  assert.equal(threat.threatMoveUci, 'd8g5');
});

test('API TacticalAnalyzer detects forced checkmate threat on eval drop', () => {
  const fenBefore = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  const rec = makeRecord(fenBefore, 'g4', {
    classification: { type: 'blunder', winDrop: 49, bestMove: 'e4', bestMoveUci: 'e2e4' },
    engineBefore: { rawCp: -70, score: '-0.7' },
    engineAfter: { rawCp: -9900, score: '#M-1', mate: -1, bestMoveUci: 'd8h4', pv: ['d8h4'] }
  });
  const threat = analyzeRecordTacticalThreat(rec);
  assert.equal(threat.category, 'mate');
  assert.equal(threat.message, MATE_THREAT_MESSAGE);
  assert.equal(threat.threatMoveUci, 'd8h4');
});
