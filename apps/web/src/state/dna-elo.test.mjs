import test from 'node:test';
import assert from 'node:assert/strict';
import core from '../../../../packages/chess-core/src/index.js';
import {
  buildActivityHeatmap,
  buildDnaEloProfile,
  buildLast30Strip,
  buildTacticsCollection,
  scoreToElo,
  topPercentForElo
} from './dna-elo.js';

const { replayPgn } = core;

function makeReviewedGame({ id, date, white = 'alex', black = 'opponent', result = '1-0', whiteElo = 1220, blackElo = 1200, acc = 82 }) {
  const pgn = [
    `[Event "Rapid"]`,
    `[Date "${date}"]`,
    `[White "${white}"]`,
    `[Black "${black}"]`,
    `[WhiteElo "${whiteElo}"]`,
    `[BlackElo "${blackElo}"]`,
    `[TimeControl "600"]`,
    `[Result "${result}"]`,
    '',
    '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1'
  ].join('\n');
  const parsed = replayPgn(pgn);
  const records = parsed.records.map((rec, idx) => ({
    ...rec,
    classification: {
      type: idx === 12 ? 'blunder' : idx === 11 ? 'great' : idx === 13 ? 'best' : idx < 4 ? 'book' : 'good',
      beforeCp: idx === 12 ? -1000 : 120,
      afterCp: idx === 12 ? -9999 : 110,
      bestMoveUci: idx === 12 ? 'f1e2' : rec.uci,
      winDrop: idx === 12 ? 45 : 2
    }
  }));
  return {
    id,
    sourceKey: `game-${id}`,
    title: `${white} vs ${black}`,
    username: white,
    importSource: 'chesscom',
    review: {
      pgn,
      finalFen: parsed.finalFen,
      headers: { ...parsed.headers, Result: result, Date: date, White: white, Black: black, WhiteElo: String(whiteElo), BlackElo: String(blackElo), TimeControl: '600' },
      summaries: { w: { accuracy: acc }, b: { accuracy: 78 } },
      records
    }
  };
}

test('scoreToElo maps 0..100 performance scores to realistic Elo anchored at baseline', () => {
  assert.equal(scoreToElo(65, 1220), 1220);
  assert.ok(scoreToElo(90, 1220) > 1350);
  assert.ok(scoreToElo(30, 1220) < 1020);
  assert.equal(scoreToElo(null, 1220), null);
  assert.ok(topPercentForElo(1221) > 1 && topPercentForElo(1221) < 25);
});

test('buildDnaEloProfile returns Elo scores (not /100) for all pillars and weakest-first ranking', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const library = [
    makeReviewedGame({ id: Date.parse('2026-11-20T12:00:00Z'), date: '2026.11.20', result: '1-0', whiteElo: 1200, acc: 80 }),
    makeReviewedGame({ id: Date.parse('2026-11-22T12:00:00Z'), date: '2026.11.22', result: '1-0', whiteElo: 1210, acc: 83 }),
    makeReviewedGame({ id: Date.parse('2026-11-25T12:00:00Z'), date: '2026.11.25', result: '1-0', whiteElo: 1221, acc: 85 })
  ];
  const profile = buildDnaEloProfile({ library, games: [], progress: { rating: 1221 }, now });

  assert.equal(profile.baselineElo, 1221);
  assert.ok(profile.estimatedElo >= 400 && profile.estimatedElo <= 2900);
  assert.equal(profile.pillars.length, 5);
  assert.equal(profile.weakestFirst.length, 5);
  assert.ok(profile.pillars.some((p) => p.id === 'blunders' && Number.isFinite(p.elo)));
  assert.ok(profile.pillars.some((p) => p.id === 'opening' && Number.isFinite(p.elo)));

  // Weakest-first order puts lowest Elo first and null-Elo dimensions last
  const nonNullElos = profile.weakestFirst.filter((d) => d.elo !== null).map((d) => d.elo);
  for (let i = 1; i < nonNullElos.length; i += 1) {
    assert.ok(nonNullElos[i] >= nonNullElos[i - 1], 'weakestFirst must be sorted ascending by Elo');
  }
});

test('buildLast30Strip marks win streaks of 3+ with flame flags', () => {
  const games = [
    { key: 'g1', outcome: 'loss', playedAt: 1700000001000 },
    { key: 'g2', outcome: 'win', playedAt: 1700000002000 },
    { key: 'g3', outcome: 'win', playedAt: 1700000003000 },
    { key: 'g4', outcome: 'win', playedAt: 1700000004000 },
    { key: 'g5', outcome: 'draw', playedAt: 1700000005000 }
  ];
  const strip = buildLast30Strip(games, []);
  assert.equal(strip.won, 3);
  assert.equal(strip.drawn, 1);
  assert.equal(strip.lost, 1);
  assert.equal(strip.bestStreak, 3);
  assert.deepEqual(strip.items.map((item) => item.onStreak), [false, true, true, true, false]);
});

test('buildActivityHeatmap aggregates 84 days into 12 weeks and counts played & reviewed games', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const library = [makeReviewedGame({ id: Date.parse('2026-11-27T12:00:00Z'), date: '2026.11.27' })];
  const heatmap = buildActivityHeatmap([], library, now, 84);
  assert.equal(heatmap.cells.length, 84);
  assert.equal(heatmap.weeks.length, 12);
  assert.equal(heatmap.totalReviewed, 1);
  assert.equal(heatmap.totalPlayed, 1);
});

test('buildTacticsCollection extracts brilliant, mates, and tactics from reviewed games', () => {
  const game = makeReviewedGame({ id: 1700000000000, date: '2026.11.28' });
  const collection = buildTacticsCollection([game]);
  assert.ok(collection.brilliant.length >= 1, 'should include Great/Brilliant blow');
  assert.ok(collection.mates.length >= 1, 'should include Smothered mate');
});

test('buildDnaEloProfile plots Elo curve from imported games using youRating', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const games = [
    { key: 'g1', outcome: 'win', youRating: 1180, playedAt: Date.parse('2026-11-28T10:00:00Z'), timeControl: '600' },
    { key: 'g2', outcome: 'loss', youRating: 1172, playedAt: Date.parse('2026-11-30T10:00:00Z'), timeControl: '600' },
    { key: 'g3', outcome: 'win', youRating: 1221, playedAt: Date.parse('2026-12-02T10:00:00Z'), timeControl: '600' }
  ];
  const profile = buildDnaEloProfile({ library: [], games, now });
  assert.equal(profile.rating.points.length, 3);
  assert.equal(profile.rating.lowest, 1172);
  assert.equal(profile.rating.highest, 1221);
  assert.equal(profile.rating.now, 1221);
  assert.equal(profile.rating.delta, 41);
});

