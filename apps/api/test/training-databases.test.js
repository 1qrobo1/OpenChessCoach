'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanChesscomGameForGuessing,
  filterEcoEntries,
  getDatabaseStats,
  loadOfflineEcoSnapshot,
  loadOfflinePuzzleDatabase,
  normalizePuzzleTheme,
  parseEcoTsv,
  queryOfflinePuzzles
} = require('../src/training-databases');

test('parseEcoTsv parses official Lichess ECO TSV rows cleanly', () => {
  const sample = [
    'eco\tname\tpgn',
    'B90\tSicilian Defense: Najdorf Variation\t1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6',
    'C50\tItalian Game\t1. e4 e5 2. Nf3 Nc6 3. Bc4',
    'D02\tQueen\'s Pawn Game: London System\t1. d4 d5 2. Bf4 Nf6 3. e3'
  ].join('\n');
  const parsed = parseEcoTsv(sample);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].eco, 'B90');
  assert.equal(parsed[0].plyCount, 10);

  const search = filterEcoEntries(parsed, { query: 'london', limit: 10 });
  assert.equal(search.total, 1);
  assert.equal(search.entries[0].eco, 'D02');

  const ecoFilter = filterEcoEntries(parsed, { eco: 'B', limit: 10 });
  assert.equal(ecoFilter.total, 1);
  assert.equal(ecoFilter.entries[0].eco, 'B90');
});

test('normalizePuzzleTheme allowlists Lichess puzzle themes and defaults safely', () => {
  assert.equal(normalizePuzzleTheme('endgame'), 'endgame');
  assert.equal(normalizePuzzleTheme('rookEndgame'), 'rookEndgame');
  assert.equal(normalizePuzzleTheme('minorEndgame'), 'minorEndgame');
  assert.equal(normalizePuzzleTheme('quietMove'), 'quietMove');
  assert.equal(normalizePuzzleTheme('../../../etc/passwd'), 'mix');
  assert.equal(normalizePuzzleTheme(''), 'mix');
});

test('offline Lichess CC0 puzzle database holds 1,000+ verified puzzles across every theme', () => {
  const db = loadOfflinePuzzleDatabase();
  assert.ok(db.count >= 1000, `Expected >= 1000 offline puzzles, got ${db.count}`);

  for (const theme of ['mix', 'endgame', 'pawnEndgame', 'rookEndgame', 'minorEndgame', 'queenEndgame', 'mate', 'quietMove', 'fork']) {
    const res = queryOfflinePuzzles({ count: 12, theme });
    assert.equal(res.mode, 'offline');
    assert.ok(res.puzzles.length >= 10, `Theme ${theme} returned only ${res.puzzles.length} puzzles`);
    for (const entry of res.puzzles) {
      assert.ok(entry.puzzle.id);
      assert.ok(entry.puzzle.fen);
      assert.ok(Array.isArray(entry.puzzle.solution) && entry.puzzle.solution.length >= 1);
    }
  }
});

test('offline ECO opening snapshot holds 3,500+ named lines and stats report real counts', () => {
  const eco = loadOfflineEcoSnapshot();
  assert.ok(eco.length >= 3500, `Expected >= 3500 offline ECO lines, got ${eco.length}`);
  const stats = getDatabaseStats();
  assert.ok(stats.offlinePuzzles >= 1000);
  assert.ok(stats.onlinePuzzles >= 6000000);
  assert.ok(stats.ecoOpenings >= 3500);
});

test('cleanChesscomGameForGuessing extracts clean playable GM PGNs and skips tiny games', () => {
  const shortGame = { rules: 'chess', pgn: '1. e4 e5 2. Nf3 Nc6' };
  assert.equal(cleanChesscomGameForGuessing(shortGame, 'magnuscarlsen'), null);

  const moves = Array.from({ length: 18 }, (_, i) => `${i + 1}. e4 {[%clk 0:09:59]} e5 {[%clk 0:09:58]}`).join(' ');
  const fullGame = {
    rules: 'chess',
    url: 'https://www.chess.com/game/live/12345',
    time_class: 'rapid',
    white: { username: 'MagnusCarlsen', result: 'win' },
    black: { username: 'Hikaru', result: 'resigned' },
    pgn: `[Event "Live Chess"]\n[UTCDate "2026.11.01"]\n[ECO "C50"]\n[ECOUrl "https://www.chess.com/openings/Italian-Game"]\n\n${moves} 1-0`
  };
  const cleaned = cleanChesscomGameForGuessing(fullGame, 'magnuscarlsen');
  assert.ok(cleaned);
  assert.equal(cleaned.playSide, 'w');
  assert.equal(cleaned.eco, 'C50');
  assert.equal(cleaned.opening, 'Italian Game');
  assert.equal(cleaned.result, '1-0');
  assert.ok(!cleaned.pgn.includes('%clk'));
});
