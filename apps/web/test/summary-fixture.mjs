// Deterministic finished review used by the Summary visual-regression test and
// its baseline capture. It is static data: no engine, no clock, no randomness.
import { Chess } from 'chess.js';
import { pgnKey } from '../src/state/library.js';

// A legal, deterministic 52-ply knight shuffle. The Summary reads the review
// records (counts, graph, accuracy), not the opening, so the moves only need
// to be valid chess.
const MOVES = [];
while (MOVES.length < 52) MOVES.push('Nf3', 'Nf6', 'Ng1', 'Ng8');

// Analysis-only variant: the Summary baseline must stay byte-stable, so this
// clone fixes the synthetic evaluations (White-oriented, positive win drop for
// the mover's bad moves) without touching the Summary fixture.
export function analysisFixture() {
  const fixture = summaryFixture();
  const records = fixture.review.records.map((record) => {
    const move = record.color === 'w' ? 1 : -1;
    const before = record.engineBefore.rawCp;
    const bad = record.classification.type === 'blunder' || record.classification.type === 'mistake';
    const after = bad ? before - move * 300 : before + move * 10;
    return {
      ...record,
      engineBefore: { ...record.engineBefore, rawCp: before, score: (before / 100).toFixed(2) },
      engineAfter: { ...record.engineAfter, rawCp: after, score: (after / 100).toFixed(2) },
      classification: {
        ...record.classification,
        beforeCp: before,
        afterCp: after,
        winDrop: Math.round(((before - after) * move / 12) * 10) / 10
      }
    };
  });
  return { ...fixture, review: { ...fixture.review, records } };
}

export function summaryFixture() {
  const chess = new Chess();
  const records = MOVES.map((san, index) => {
    const prevFen = chess.fen();
    const move = chess.move(san);
    const before = 24 + (index % 9) * 22 - (index > 30 ? 150 : 0);
    const after = index === 23 ? -240 : index === 39 ? 320 : before + (index % 4 === 0 ? -28 : 16);
    const type = index === 23 ? 'blunder'
      : index === 39 ? 'great'
        : index === 31 ? 'mistake'
          : index % 11 === 0 ? 'inaccuracy'
            : index < 10 ? 'book'
              : index % 6 === 0 ? 'excellent' : 'good';
    return {
      ply: index + 1,
      moveNumber: Math.floor(index / 2) + 1,
      color: move.color,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion || ''}`,
      prevFen,
      fen: chess.fen(),
      engineBefore: { rawCp: before, score: (before / 100).toFixed(2) },
      engineAfter: { rawCp: after, score: (after / 100).toFixed(2) },
      classification: {
        type,
        beforeCp: before,
        afterCp: after,
        winDrop: Math.max(0, (before - after) * (move.color === 'w' ? 1 : -1) / 12),
        bestMoveUci: index === 23 ? 'f6d5' : index === 31 ? 'e7g5' : undefined,
        bestMove: index === 23 ? 'Nd5' : index === 31 ? 'Bg5' : undefined
      }
    };
  });
  const pgnMoves = records.map((record) => `${record.color === 'w' ? `${record.moveNumber}. ` : ''}${record.san}`).join(' ');
  const headers = {
    Event: 'Rated Rapid game',
    Site: 'Local fixture',
    Date: '2026.11.20',
    White: 'stone_bishop',
    Black: 'patient_queen',
    Result: '1-0',
    WhiteElo: '1660',
    BlackElo: '1604',
    TimeControl: '600+0',
    Opening: 'Sicilian Defence',
    Termination: 'Normal'
  };
  const pgn = `${Object.entries(headers).map(([name, value]) => `[${name} "${value}"]`).join('\n')}\n\n${pgnMoves} 1-0\n`;
  return {
    id: 99001,
    sourceKey: pgnKey(pgn),
    title: 'stone_bishop vs patient_queen',
    importSource: 'lichess',
    username: 'stone_bishop',
    externalId: 'SummaryFixture1',
    accountId: 'lichess:stone_bishop',
    accountLabel: 'Lichess',
    review: {
      headers,
      pgn,
      records,
      summaries: {
        w: { accuracy: 84.6, gameRating: 1725 },
        b: { accuracy: 76.9, gameRating: 1580 }
      },
      analysisSettings: { engine: 'Stockfish', depth: 14, threads: 1, hashMb: 256, recheckedMoves: 2, verificationDepth: 18 }
    }
  };
}
