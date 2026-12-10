import test from 'node:test';
import assert from 'node:assert/strict';
import core from '@openchesscoach/core';
import { Chess } from 'chess.js';
import { buildAnnotatedCoachPgn, suggestedPgnFilename } from './export-pgn.js';

const { replayPgn } = core;

function buildReviewedGame() {
  const chess = new Chess();
  // Short real tactical game with a book opening, blunder, and royal fork!
  const moves = [
    { san: 'e4', type: 'book', rawCp: 20, score: '+0.20' },
    { san: 'e5', type: 'book', rawCp: 25, score: '+0.25' },
    { san: 'Nf3', type: 'best', rawCp: 30, score: '+0.30' },
    { san: 'Nc6', type: 'best', rawCp: 25, score: '+0.25' },
    { san: 'Bc4', type: 'excellent', rawCp: 30, score: '+0.30' },
    { san: 'Nf6', type: 'best', rawCp: 25, score: '+0.25' },
    { san: 'Ng5', type: 'great', rawCp: 70, score: '+0.70' },
    { san: 'Bc5', type: 'blunder', rawCp: 480, score: '+4.80', bestMove: 'd5', bestMoveUci: 'd7d5' },
    { san: 'Nxf7', type: 'brilliant', rawCp: 540, score: '+5.40' }
  ];
  const records = [];
  for (let i = 0; i < moves.length; i += 1) {
    const prevFen = chess.fen();
    const played = chess.move(moves[i].san);
    assert.ok(played, `Expected legal move ${moves[i].san}`);
    records.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: played.color,
      san: played.san,
      uci: `${played.from}${played.to}${played.promotion || ''}`,
      prevFen,
      fen: chess.fen(),
      captured: Boolean(played.captured),
      engineBefore: { rawCp: i === 0 ? 20 : moves[i - 1].rawCp, bestMove: moves[i].bestMove, bestMoveUci: moves[i].bestMoveUci },
      engineAfter: { rawCp: moves[i].rawCp, score: moves[i].score },
      classification: {
        type: moves[i].type,
        bestMove: moves[i].bestMove,
        bestMoveUci: moves[i].bestMoveUci,
        centipawnLoss: moves[i].type === 'blunder' ? 410 : 0
      }
    });
  }
  return {
    headers: {
      Event: 'Live Chess',
      Site: 'Chess.com',
      Date: '2026.11.28',
      White: 'Magnus',
      Black: 'Opponent',
      Opening: 'Two Knights Defense',
      Result: '1-0'
    },
    summaries: {
      w: { accuracy: 96.4 },
      b: { accuracy: 61.8 }
    },
    records
  };
}

test('buildAnnotatedCoachPgn embeds classifications, NAGs, tactical motifs, evals, and coach comments and round-trips', () => {
  const review = buildReviewedGame();
  const pgn = buildAnnotatedCoachPgn(review);

  // Headers include Annotator and accuracy tags
  assert.match(pgn, /\[Annotator "OpenChessCoach"\]/);
  assert.match(pgn, /\[WhiteAccuracy "96\.4"\]/);
  assert.match(pgn, /\[BlackAccuracy "61\.8"\]/);
  assert.match(pgn, /\{Analyzed by OpenChessCoach \| White accuracy: 96\.4% \| Black accuracy: 61\.8%\}/);

  // Move classifications + NAGs + coach comments are embedded
  assert.match(pgn, /1\. e4\s+\{\[Book/);
  assert.match(pgn, /4\.\.\. Bc5 \$4\s+\{\[Blunder/);
  assert.match(pgn, /d5/);
  assert.match(pgn, /5\. Nxf7 \$3\s+\{\[Brilliant/);
  assert.match(pgn, /Brilliant follow-up:/);

  // Every move replays cleanly with chess-core replayPgn
  const parsed = replayPgn(pgn);
  assert.deepEqual(parsed.records.map((r) => r.san), review.records.map((r) => r.san));
  assert.equal(parsed.headers.White, 'Magnus');
  assert.equal(parsed.headers.Result, '1-0');
});

test('suggestedPgnFilename formats a clean .pgn filename from headers', () => {
  const name = suggestedPgnFilename({
    headers: { White: 'Player One', Black: 'GM/Bot', Date: '2026.11.28' }
  });
  assert.equal(name, 'Player-One-vs-GM-Bot-2026-11-28-annotated.pgn');
});
