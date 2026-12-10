import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  EVAL_SYMBOLS,
  analyzeOpeningWeaknesses,
  analyzeTimeManagement,
  classifyTimeControlBucket,
  computeEndgameTypeStats,
  cpToEvalSymbol,
  extractBlunderGridEntries,
  extractForcingMoves,
  flipFenTurn,
  formatEvalScore,
  listAllLegalMovesSorted,
  pickWeightedOpeningMove,
  rankOpeningModels,
  scoreEvalPrediction
} from './drill-engines.js';
import {
  BLINDFOLD_DRILL_BANK,
  CURATED_OPENING_MODELS,
  ELITE_OPENING_BOOK_FALLBACK,
  ENDGAME_STUDY_GAMES,
  EVAL_DRILL_POSITIONS,
  MANEUVERS_FLOW_BANK,
  QUIET_MOVES_BANK,
  SAMPLE_TIMED_GAMES,
  THINKING_PROCESS_BANK
} from '../data/advanced-drills-bank.js';
import { ENDGAME_TRAINER_BANK } from '../data/endgame-bank.js';

test('classical eval symbol mapping and scoring cover all 7 tiers', () => {
  assert.equal(EVAL_SYMBOLS.length, 7);
  assert.equal(cpToEvalSymbol(320), '+-');
  assert.equal(cpToEvalSymbol(150), '±');
  assert.equal(cpToEvalSymbol(60), '⩲');
  assert.equal(cpToEvalSymbol(10), '=');
  assert.equal(cpToEvalSymbol(-60), '⩱');
  assert.equal(cpToEvalSymbol(-150), '∓');
  assert.equal(cpToEvalSymbol(-300), '-+');
  assert.equal(cpToEvalSymbol(0, 3), '+-');
  assert.equal(cpToEvalSymbol(0, -2), '-+');
  assert.equal(formatEvalScore(197), '+1.97');
  assert.equal(formatEvalScore(-85), '-0.85');
  assert.equal(formatEvalScore(0, 2), '+M2');

  assert.equal(scoreEvalPrediction('⩲', '⩲').points, 100);
  assert.equal(scoreEvalPrediction('⩲', '±').points, 65);
  assert.equal(scoreEvalPrediction('+-', '-+').points, 0);
});

test('flipFenTurn flips side to move cleanly for Thinking Process prophylaxis step', () => {
  const pos = THINKING_PROCESS_BANK[0];
  const flipped = flipFenTurn(pos.fen);
  const orig = new Chess(pos.fen);
  const next = new Chess(flipped);
  assert.notEqual(orig.turn(), next.turn());
  assert.ok(next.moves().length > 0);
});

test('extractForcingMoves prioritizes checks, then captures, then threats', () => {
  const forcing = extractForcingMoves(THINKING_PROCESS_BANK[0].fen);
  assert.ok(forcing.length > 0);
  const order = { check: 0, capture: 1, threat: 2 };
  for (let i = 1; i < forcing.length; i += 1) {
    assert.ok(order[forcing[i].category] >= order[forcing[i - 1].category]);
  }
  const all = listAllLegalMovesSorted(THINKING_PROCESS_BANK[0].fen);
  assert.ok(all.length >= forcing.length);
});

test('pickWeightedOpeningMove samples proportionally to elite game counts', () => {
  const moves = ELITE_OPENING_BOOK_FALLBACK['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -'];
  const first = pickWeightedOpeningMove(moves, () => 0.01);
  const last = pickWeightedOpeningMove(moves, () => 0.99);
  assert.equal(first.san, 'e4');
  assert.equal(last.san, 'c4');
  assert.ok(first.probability > 35);
});

test('analyzeTimeManagement parses Lichess & Chess.com clock PGNs accurately', () => {
  assert.equal(classifyTimeControlBucket('60+0'), 'bullet');
  assert.equal(classifyTimeControlBucket('300+0'), 'blitz');
  assert.equal(classifyTimeControlBucket('600+0'), 'rapid');
  assert.equal(classifyTimeControlBucket('1800+0'), 'classical');

  const report = analyzeTimeManagement(SAMPLE_TIMED_GAMES, { username: 'ClubPlayer', timeControl: 'all', limit: 25 });
  assert.equal(report.gamesWithClocks, 3);
  assert.ok(report.totalMoves > 40);
  assert.ok(report.avgOverall > 0);
  assert.ok(report.timeTroubleGames >= 1);
  assert.ok(report.slowestMoves.length >= 1);
  assert.ok(report.insights.length >= 1);
});

test('analyzeOpeningWeaknesses detects losing lines by color and ECO', () => {
  const report = analyzeOpeningWeaknesses(SAMPLE_TIMED_GAMES, { username: 'ClubPlayer' });
  assert.equal(report.totalGames, 3);
  assert.ok(report.weaknesses.length >= 1);
  assert.ok(report.weaknesses.some((w) => w.eco === 'B20' || w.eco === 'D02'));
  assert.ok(report.strengths.some((s) => s.eco === 'C50'));
});

test('rankOpeningModels returns GMs with positive winrate ordered by game count', () => {
  const ranked = rankOpeningModels(CURATED_OPENING_MODELS[0].records, { color: 'w' });
  assert.ok(ranked.length >= 3);
  assert.ok(ranked[0].games >= ranked[1].games);
  assert.ok(ranked.every((r) => r.scorePct >= 50));
});

test('extractBlunderGridEntries extracts blunders from reviewed games', () => {
  const fakeLibrary = [
    {
      title: 'Alice vs Bob',
      importSource: 'lichess',
      review: {
        headers: { White: 'Alice', Black: 'Bob' },
        records: [
          {
            ply: 15,
            moveNumber: 8,
            color: 'w',
            san: 'Ng5',
            uci: 'f3g5',
            prevFen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
            classification: { type: 'blunder', bestMove: 'Bb5', bestMoveUci: 'f1b5', winDrop: 32 }
          }
        ]
      }
    }
  ];
  const grid = extractBlunderGridEntries(fakeLibrary, { username: 'Alice' });
  assert.equal(grid.length, 1);
  assert.equal(grid[0].bestSan, 'Bb5');
});

test('computeEndgameTypeStats summarizes all 5 endgame categories', () => {
  const stats = computeEndgameTypeStats(ENDGAME_TRAINER_BANK, { [ENDGAME_TRAINER_BANK[0].puzzleKey]: true });
  assert.equal(stats.length, 5);
  const pawn = stats.find((s) => s.id === 'pawn');
  assert.ok(pawn.total >= 5);
  assert.equal(pawn.solved, 1);
});

test('every FEN, PGN, and solution move in advanced-drills-bank is 100% legal in chess.js', () => {
  for (const pos of THINKING_PROCESS_BANK) {
    const c = new Chess(pos.fen);
    const m = c.move(pos.sfBestSan);
    assert.ok(m, `ThinkingProcess ${pos.id}: illegal sfBestSan ${pos.sfBestSan}`);
  }

  for (const ex of BLINDFOLD_DRILL_BANK) {
    const c = new Chess();
    c.loadPgn(ex.pgn);
    assert.equal(c.turn(), ex.sideToMove, `Blindfold ${ex.id}: turn mismatch`);
    const m = c.move(ex.bestSan);
    assert.ok(m, `Blindfold ${ex.id}: illegal bestSan ${ex.bestSan}`);
  }

  for (const qm of QUIET_MOVES_BANK) {
    const c = new Chess(qm.prevFen);
    for (const uci of qm.solution) {
      const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      assert.ok(m, `QuietMove ${qm.puzzleKey}: illegal uci ${uci}`);
    }
  }

  for (const ev of EVAL_DRILL_POSITIONS) {
    const c = new Chess(ev.fen);
    const m = c.move(ev.sfBestSan);
    assert.ok(m, `EvalDrill ${ev.id}: illegal sfBestSan ${ev.sfBestSan}`);
  }

  for (const mf of MANEUVERS_FLOW_BANK) {
    const c = new Chess(mf.startFen);
    for (const step of mf.steps) {
      const p = c.move({ from: step.playerUci.slice(0, 2), to: step.playerUci.slice(2, 4) });
      assert.ok(p, `Maneuver ${mf.id}: illegal playerUci ${step.playerUci}`);
      if (step.replyUci) {
        const r = c.move({ from: step.replyUci.slice(0, 2), to: step.replyUci.slice(2, 4) });
        assert.ok(r, `Maneuver ${mf.id}: illegal replyUci ${step.replyUci}`);
      }
    }
  }

  for (const study of ENDGAME_STUDY_GAMES) {
    const c = new Chess(study.fen);
    assert.ok(c.moves().length > 0, `EndgameStudy ${study.id}: no legal moves`);
  }
});
