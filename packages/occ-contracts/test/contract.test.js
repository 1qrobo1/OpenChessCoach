'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  CONTRACT_VERSION,
  ContractError,
  classifySeconds,
  computeGameId,
  identifyPlayer,
  normalizeDate,
  parseTimeControl,
  summarizeGame,
  toPublicGame,
  validateAnalyticsReport,
  validateGameSummary,
  validateObservation,
  validateReviewPayload,
  validateSnapshotManifest
} = require('../src');

// A public-domain game (Morphy–Duke of Brunswick, Paris 1858) used as a
// synthetic fixture. No collected or protected dataset is used anywhere.
const OPERA_PGN = `[Event "Paris"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[White "Morphy, Paul"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]
[TimeControl "-"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

function reviewFixture() {
  return {
    headers: { White: 'Alpha', Black: 'Beta', Result: '1-0' },
    finalFen: '8/8/8/8/8/8/8/K6k w - - 0 2',
    records: [
      {
        ply: 0,
        moveNumber: 1,
        color: 'w',
        san: 'e4',
        uci: 'e2e4',
        classification: { type: 'best', centipawnLoss: 0, beforeCp: 20, afterCp: 25 }
      },
      {
        ply: 1,
        moveNumber: 1,
        color: 'b',
        san: 'e5',
        uci: 'e7e5',
        classification: { type: 'book', centipawnLoss: 0, beforeCp: 25, afterCp: 20 }
      }
    ],
    summaries: { w: { accuracy: 96.4 }, b: { accuracy: 88.1 } },
    analysisSettings: { depth: 14 }
  };
}

test('time controls are bucketed without inventing a category', () => {
  assert.equal(parseTimeControl('60+0').category, 'bullet');
  assert.equal(parseTimeControl('179+0').category, 'bullet');
  assert.equal(parseTimeControl('180+0').category, 'blitz');
  // 300+5 estimates 500s over 40 moves, which crosses the 480s blitz boundary.
  assert.equal(parseTimeControl('300+5').category, 'rapid');
  assert.equal(parseTimeControl('480+0').category, 'rapid');
  assert.equal(parseTimeControl('600+5').category, 'rapid');
  assert.equal(parseTimeControl('1500+0').category, 'classical');
  assert.equal(parseTimeControl('1/86400').category, 'correspondence');
  assert.equal(parseTimeControl('40/7200:1800').category, 'unknown');
  assert.equal(parseTimeControl('-').category, 'unknown');
  assert.equal(parseTimeControl(undefined).category, 'unknown');
  assert.equal(classifySeconds(0), 'unknown');
});

test('played dates reject impossible and unknown values', () => {
  assert.equal(normalizeDate('2024.02.29'), '2024-02-29');
  assert.equal(normalizeDate('2023.02.29'), null);
  assert.equal(normalizeDate('2024.??.??'), null);
  assert.equal(normalizeDate('not-a-date'), null);
});

test('summarizeGame is stable and preserves provenance-free fields', () => {
  const game = summarizeGame({ pgn: OPERA_PGN });
  assert.equal(game.result, '1-0');
  assert.equal(game.plyCount, 33);
  assert.equal(game.moves[0], 'e4');
  assert.equal(game.moves.at(-1), 'Rd8#');
  assert.equal(game.playerColor, null);
  assert.equal(game.playedAt, null);
  assert.equal(game.timeControl.category, 'unknown');
  assert.match(game.id, /^[a-f0-9]{16,64}$/);
  assert.equal(game.id, summarizeGame({ pgn: OPERA_PGN.replace(/\r\n/g, '\n') }).id);

  const asWhite = summarizeGame({ pgn: OPERA_PGN, player: 'morphy, paul' });
  assert.equal(asWhite.playerColor, 'w');
  assert.equal(identifyPlayer({ White: 'Same', Black: 'same' }, 'same'), null);

  const listed = toPublicGame(game);
  assert.equal(listed.pgn, undefined);
  assert.equal(toPublicGame(game, { includePgn: true }).pgn.length > 0, true);
});

test('game ids change when the movetext or players change', () => {
  const base = summarizeGame({ pgn: OPERA_PGN });
  const otherPlayer = OPERA_PGN.replace('Morphy, Paul', 'Morphy, P.');
  const changed = summarizeGame({ pgn: otherPlayer });
  assert.notEqual(base.id, changed.id);

  const records = [{ san: 'e4' }, { san: 'e5' }];
  assert.equal(computeGameId({ White: 'A' }, records), computeGameId({ White: 'A' }, [...records]));
  assert.notEqual(computeGameId({ White: 'A' }, records), computeGameId({ White: 'A' }, [{ san: 'd4' }]));
});

test('summarizeGame rejects unusable PGNs', () => {
  assert.throws(() => summarizeGame({ pgn: '' }), ContractError);
  assert.throws(() => summarizeGame({ pgn: '[Event "Empty"]\n\n*' }), /no playable moves/);
});

test('game summary validation is structural and provenance-aware', () => {
  const game = summarizeGame({
    pgn: OPERA_PGN,
    provenance: {
      snapshotId: 'snap-1',
      sourceLabel: 'fixture',
      sourceDigest: 'abc',
      ingestedAt: '2026-01-01T00:00:00.000Z'
    }
  });
  assert.deepEqual(validateGameSummary(game, { requireProvenance: true }), { ok: true, errors: [] });
  assert.equal(validateGameSummary({ ...game, result: 'win' }).ok, false);
  assert.equal(validateGameSummary({ ...game, playerColor: 'x' }).ok, false);
  assert.equal(validateGameSummary({ ...game, id: 'nope' }).ok, false);

  const withoutProvenance = summarizeGame({ pgn: OPERA_PGN });
  const strict = validateGameSummary(withoutProvenance, { requireProvenance: true });
  assert.equal(strict.ok, false);
  assert.match(strict.errors.join(' '), /provenance is required/);
});

test('review payload validation accepts the documented shape and rejects drift', () => {
  const payload = reviewFixture();
  assert.deepEqual(validateReviewPayload(payload), { ok: true, errors: [] });

  assert.equal(validateReviewPayload({ ...payload, records: [] }).ok, false);
  assert.equal(validateReviewPayload({ ...payload, summaries: {} }).ok, false);
  assert.equal(validateReviewPayload({
    ...payload,
    records: [{ ...payload.records[0], classification: { ...payload.records[0].classification, type: 'winning' } }]
  }).ok, false);
  assert.equal(validateReviewPayload({
    ...payload,
    records: [{ ...payload.records[0], classification: { ...payload.records[0].classification, beforeCp: undefined } }]
  }).ok, false);
});

test('snapshot manifest validation enforces immutability', () => {
  const manifest = {
    schemaVersion: 1,
    immutable: true,
    snapshotId: 'abc',
    createdAt: '2026-01-01T00:00:00.000Z',
    contractVersion: CONTRACT_VERSION,
    gameCount: 1,
    games: [{ id: 'a'.repeat(32), sourceFile: 'fixture.pgn', digest: 'd', plyCount: 33 }],
    source: { label: 'fixture', digest: 's', fileCount: 1 },
    rejected: []
  };
  assert.deepEqual(validateSnapshotManifest(manifest), { ok: true, errors: [] });
  assert.equal(validateSnapshotManifest({ ...manifest, immutable: false }).ok, false);
  assert.equal(validateSnapshotManifest({ ...manifest, games: [] }).ok, false);
});

test('observation validation requires explicit source-method provenance', () => {
  const observation = {
    observationId: 'obs-1',
    gameId: 'a'.repeat(32),
    ply: 4,
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    sourceMethod: 'chessigma',
    methodVersion: '2.1',
    label: 'inaccuracy',
    independence: 'shared-engine',
    provenance: { generatedBy: 'chessigma-export', exportedAt: '2026-01-01T00:00:00.000Z' }
  };
  assert.deepEqual(validateObservation(observation), { ok: true, errors: [] });
  assert.equal(validateObservation({ ...observation, independence: 'truth' }).ok, false);
  assert.equal(validateObservation({ ...observation, methodVersion: '' }).ok, false);
});

test('analytics report validation pins the contract version', () => {
  const report = {
    contractVersion: CONTRACT_VERSION,
    player: { name: 'Alpha', games: 1 },
    totals: { games: 1 },
    timeControls: [],
    openings: { top: [], unclassified: 0 },
    trends: { direction: 'insufficient-data' },
    limitations: []
  };
  assert.deepEqual(validateAnalyticsReport(report), { ok: true, errors: [] });
  assert.equal(validateAnalyticsReport({ ...report, contractVersion: '0.9.0' }).ok, false);
  assert.equal(validateAnalyticsReport({ ...report, trends: { direction: 'great' } }).ok, false);
});
