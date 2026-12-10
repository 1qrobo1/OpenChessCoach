import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  classifyBlunderFixMove,
  isBlunderFixAccepted,
  normalizePublicWoodpeckerPuzzles,
  normalizePublicWoodpeckerPuzzlesAsync,
  clearWoodpeckerNormalizeCache,
  woodpeckerNormalizeCacheSize
} from '../src/state/training.js';

// Real legal game so each puzzle's solution move is legal at its initialPly.
const PGN = '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0';

const game = new Chess();
game.loadPgn(PGN);
const UCIS = game.history({ verbose: true }).map((move) => move.from + move.to + (move.promotion || ''));

function entry(index, overrides = {}) {
  const ply = index % UCIS.length;
  return {
    puzzle: { id: `p-${index}`, initialPly: ply, rating: 1500, themes: ['mate'], solution: [UCIS[ply]] },
    game: { id: `g-${index}`, pgn: PGN, perf: 'blitz', players: [{ name: 'White', color: 'white' }, { name: 'Black', color: 'black' }] },
    ...overrides
  };
}

const PUZZLE_SOLUTION_FIXTURE = {
  puzzle: { id: 'full-line', initialPly: 0, rating: 1500, themes: ['opening'], solution: ['e2e4', 'e7e5', 'g1f3'] },
  game: { id: 'full-game', pgn: PGN, perf: 'blitz', players: [{ name: 'White', color: 'white' }, { name: 'Black', color: 'black' }] }
};

test.beforeEach(() => clearWoodpeckerNormalizeCache());

test('async normalization matches the synchronous output exactly', async () => {
  const pool = [
    entry(0), entry(1), entry(2),
    { puzzle: { id: 'no-solution' }, game: { pgn: PGN } },
    { puzzle: { id: 'no-pgn' }, game: { pgn: '' } },
    entry(3), entry(4)
  ];
  const sync = normalizePublicWoodpeckerPuzzles(pool);
  const async = await normalizePublicWoodpeckerPuzzlesAsync(pool, { chunkSize: 2, schedule: async () => {} });
  assert.deepEqual(async, sync);
  assert.equal(async.length, sync.length);
  assert.equal(async.length > 0, true);
});

test('the pool is processed in chunks and yields between them', async () => {
  let yields = 0;
  const progress = [];
  const pool = Array.from({ length: 5 }, (_, index) => entry(index));
  const result = await normalizePublicWoodpeckerPuzzlesAsync(pool, {
    chunkSize: 2,
    schedule: async () => { yields += 1; },
    onProgress: (done, total) => progress.push(`${done}/${total}`)
  });
  assert.equal(result.length, 5);
  assert.equal(yields, 2, 'chunks of 2 over 5 items yield twice');
  assert.deepEqual(progress, ['2/5', '4/5', '5/5']);
});

test('normalized positions are cached by puzzle id and reused on a repeat pool', async () => {
  const pool = [entry(10), entry(11), entry(12)];
  const first = await normalizePublicWoodpeckerPuzzlesAsync(pool, { schedule: async () => {} });
  assert.equal(first.length, 3);
  assert.equal(woodpeckerNormalizeCacheSize(), 3);

  // The same ids with a now-unparseable PGN must still come back from the cache.
  const broken = pool.map((item) => ({ ...item, game: { ...item.game, pgn: 'this is not a pgn' } }));
  const second = await normalizePublicWoodpeckerPuzzlesAsync(broken, { schedule: async () => {} });
  assert.deepEqual(second, first);
});

test('normalization stores the complete solution line, not only the first move', () => {
  const full = PUZZLE_SOLUTION_FIXTURE;
  const normalized = normalizePublicWoodpeckerPuzzles([full])[0];
  assert.ok(normalized, 'the full line is playable');
  assert.deepEqual(normalized.solution, full.puzzle.solution);
  assert.equal(normalized.solutionLine.length, full.puzzle.solution.length);
  assert.deepEqual(normalized.solutionLine.map((move) => move.san), ['e4', 'e5', 'Nf3']);
  assert.deepEqual(normalized.solutionLine.map((move) => move.color), ['w', 'b', 'w']);
  assert.match(normalized.solutionLine[2].fenAfter, /^rnbqkbnr\/pppp1ppp\/8\/4p3\/4P3\/5N2\/PPPP1PPP\/RNBQKB1R b/);
  assert.equal(normalized.answerUci, full.puzzle.solution[0]);
});

test('unparseable entries are cached as a miss, not retried', async () => {
  const pool = [{ puzzle: { id: 'bad-1', solution: ['e2e4'] }, game: { pgn: 'nope' } }];
  const first = await normalizePublicWoodpeckerPuzzlesAsync(pool, { schedule: async () => {} });
  assert.deepEqual(first, []);
  assert.equal(woodpeckerNormalizeCacheSize(), 1);

  const second = await normalizePublicWoodpeckerPuzzlesAsync(pool, { schedule: async () => {} });
  assert.deepEqual(second, []);
});

test('Blunder Fix accepts good-or-better classifications only', () => {
  for (const type of ['good', 'excellent', 'best', 'great', 'only-move']) {
    assert.equal(isBlunderFixAccepted({ type }), true, `${type} should be accepted`);
  }
  for (const type of ['book', 'inaccuracy', 'mistake', 'miss', 'blunder', undefined]) {
    assert.equal(isBlunderFixAccepted(type ? { type } : undefined), false, `${type} should not be accepted`);
  }
  assert.equal(isBlunderFixAccepted('best'), true);
});

test('Blunder Fix uses the shared classifier for a non-best improvement', () => {
  const position = new Chess();
  const move = position.move('Nf3');
  const record = {
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: position.fen(),
    color: 'w',
    san: move.san,
    uci: move.lan
  };
  const classify = (afterCp) => classifyBlunderFixMove(record, { rawCp: 50, bestMoveUci: 'e2e4' }, { rawCp: afterCp });

  const good = classify(30);
  assert.equal(good.type, 'good');
  assert.equal(isBlunderFixAccepted(good), true);

  const inaccurate = classify(-50);
  assert.equal(inaccurate.type, 'inaccuracy');
  assert.equal(isBlunderFixAccepted(inaccurate), false);
});

test('clearing the cache empties it', async () => {
  await normalizePublicWoodpeckerPuzzlesAsync([entry(20)], { schedule: async () => {} });
  assert.equal(woodpeckerNormalizeCacheSize(), 1);
  clearWoodpeckerNormalizeCache();
  assert.equal(woodpeckerNormalizeCacheSize(), 0);
});

test('non-array input still yields an empty result', async () => {
  assert.deepEqual(await normalizePublicWoodpeckerPuzzlesAsync(null), []);
  assert.deepEqual(await normalizePublicWoodpeckerPuzzlesAsync(undefined, { chunkSize: 1 }), []);
});
