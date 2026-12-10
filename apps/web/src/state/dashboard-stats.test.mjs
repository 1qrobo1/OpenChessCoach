import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDashboardAnalytics, resolveUserColorForItem } from './dashboard-stats.js';

function makeRecord({ ply, moveNumber, color, type, accuracy, fen }) {
  return {
    ply,
    moveNumber,
    color,
    san: 'Nf3',
    fen: fen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    classification: { type, accuracy }
  };
}

test('computeDashboardAnalytics returns clean null/zero states when empty (zero filler data)', () => {
  const stats = computeDashboardAnalytics({});
  assert.equal(stats.overview.gamesReviewed, 0);
  assert.equal(stats.overview.totalGamesTracked, 0);
  assert.equal(stats.overview.avgAccuracy, null);
  assert.equal(stats.overview.record.winRate, null);
  assert.equal(stats.overview.blundersPerGame, null);
  assert.equal(stats.overview.puzzleSolveRate, null);
  assert.equal(stats.moveQuality.totalMoves, 0);
  assert.equal(stats.phaseAccuracy.opening.accuracy, null);
  assert.equal(stats.phaseAccuracy.middlegame.accuracy, null);
  assert.equal(stats.phaseAccuracy.endgame.accuracy, null);
  assert.deepEqual(stats.accuracyTrend, []);
  assert.deepEqual(stats.recentGames, []);
});

test('computeDashboardAnalytics derives exact W/D/L, phase accuracy, move quality, and trend from real games', () => {
  const library = [
    {
      id: 'g2',
      title: '1qschool1 vs RivalA',
      opening: 'Sicilian Defense',
      createdAt: Date.UTC(2026, 2, 10),
      review: {
        headers: { White: '1qschool1', Black: 'RivalA', Result: '1-0' },
        summaries: { w: { accuracy: 86.4 }, b: { accuracy: 71.0 } },
        records: [
          makeRecord({ ply: 0, moveNumber: 1, color: 'w', type: 'book', accuracy: 96 }),
          makeRecord({ ply: 2, moveNumber: 2, color: 'w', type: 'best', accuracy: 92 }),
          makeRecord({ ply: 24, moveNumber: 13, color: 'w', type: 'brilliant', accuracy: 100 }),
          makeRecord({ ply: 28, moveNumber: 15, color: 'w', type: 'mistake', accuracy: 58 }),
          makeRecord({ ply: 66, moveNumber: 34, color: 'w', type: 'best', accuracy: 86, fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 34' }),
          makeRecord({ ply: 1, moveNumber: 1, color: 'b', type: 'blunder', accuracy: 12 })
        ]
      }
    },
    {
      id: 'g1',
      title: 'RivalB vs 1qschool1',
      opening: 'Caro-Kann Defense',
      createdAt: Date.UTC(2026, 2, 8),
      review: {
        headers: { White: 'RivalB', Black: '1qschool1', Result: '1-0' },
        summaries: { w: { accuracy: 88.0 }, b: { accuracy: 64.0 } },
        records: [
          makeRecord({ ply: 1, moveNumber: 1, color: 'b', type: 'best', accuracy: 88 }),
          makeRecord({ ply: 25, moveNumber: 13, color: 'b', type: 'blunder', accuracy: 20 }),
          makeRecord({ ply: 65, moveNumber: 33, color: 'b', type: 'inaccuracy', accuracy: 70, fen: '4k3/8/8/8/8/8/4P3/4K3 b - - 0 33' })
        ]
      }
    }
  ];

  const stats = computeDashboardAnalytics({
    library,
    games: [
      { id: 'g3', white: '1qschool1', black: 'RivalC', result: '1/2-1/2', pgn: '[Event "Live"] 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1/2-1/2' }
    ],
    progress: {
      solved: { p1: true, p2: true, p3: true },
      attempts: 4,
      correct: 3
    },
    accountSync: { accounts: [{ username: '1qschool1' }] },
    dnaProfile: {
      baselineElo: 1350,
      weakestFirst: [
        { id: 'blunders', displayLabel: 'Blunders', elo: 1220, sampleCount: 2 },
        { id: 'opening', displayLabel: 'Openings', elo: 1410, sampleCount: 2 },
        { id: 'tactics', displayLabel: 'Tactics', elo: 1360, sampleCount: 2 },
        { id: 'conversion', displayLabel: 'Conversion', elo: 1300, sampleCount: 1 },
        { id: 'clock', displayLabel: 'Clock', elo: null, sampleCount: 0 }
      ]
    }
  });

  assert.equal(stats.overview.gamesReviewed, 2);
  assert.equal(stats.overview.totalGamesTracked, 3);
  assert.equal(stats.overview.avgAccuracy, 75.2);
  assert.deepEqual(stats.overview.record, { wins: 1, draws: 1, losses: 1, total: 3, winRate: 33.3 });
  assert.equal(stats.overview.blundersPerGame, 0.5);
  assert.equal(stats.overview.puzzlesSolved, 3);
  assert.equal(stats.overview.puzzleSolveRate, 75);

  // Move quality only counts user's own moves (not opponent's blunder in g2!)
  assert.equal(stats.moveQuality.blunder, 1);
  assert.equal(stats.moveQuality.brilliant, 1);
  assert.equal(stats.moveQuality.best, 3);
  assert.equal(stats.moveQuality.mistake, 1);
  assert.equal(stats.moveQuality.inaccuracy, 1);
  assert.equal(stats.moveQuality.totalMoves, 8);

  // Phase accuracy & move-icon grades (Opening, Middlegame, Endgame, Tactics + Overall)
  assert.equal(stats.phaseAccuracy.opening.accuracy, 92); // (96 + 92 + 88)/3
  assert.equal(stats.phaseAccuracy.middlegame.accuracy, 59.3); // (100 + 58 + 20)/3
  assert.equal(stats.phaseAccuracy.endgame.accuracy, 78); // (86 + 70)/2
  assert.ok(stats.phaseAccuracy.tactics.moves >= 2);
  assert.ok(stats.phaseAccuracy.opening.grade?.type);
  assert.ok(stats.phaseAccuracy.middlegame.grade?.type);
  assert.ok(stats.phaseAccuracy.endgame.grade?.type);
  assert.ok(stats.phaseAccuracy.tactics.grade?.type);
  assert.ok(stats.overview.overallGrade?.type);
  assert.ok(stats.recentGames[0].overallGrade?.type);

  // Trend is oldest -> newest (g1 then g2)
  assert.deepEqual(stats.accuracyTrend.map((pt) => pt.id), ['g1', 'g2']);

  // Canonical 5 DNA pillars preserved (including null safety for unrated Clock pillar)
  assert.deepEqual(stats.dnaPillars.map((p) => p.id), ['opening', 'blunders', 'tactics', 'conversion', 'clock']);
  assert.equal(stats.dnaPillars[0].delta, 60);
  assert.equal(stats.dnaPillars[1].delta, -130);
  assert.equal(stats.dnaPillars[4].elo, null);
  assert.equal(stats.dnaPillars[4].delta, null);
  assert.equal(stats.dnaPillars[4].pct, 0);
  assert.equal(stats.weakestPillar.id, 'blunders');
});

test('resolveUserColorForItem identifies connected black handle cleanly', () => {
  const handles = new Set(['1qschool1']);
  const color = resolveUserColorForItem({ review: { headers: { White: 'Other', Black: '1QSchool1' } } }, handles);
  assert.equal(color, 'b');
});
