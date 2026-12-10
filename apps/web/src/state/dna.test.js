import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDnaReport,
  DNA_CONFIG,
  CHESSCOM_EDGES,
  CHESSCOM_BOOK
} from './dna.js';

function record({
  ply = 0,
  color = 'w',
  type = 'best',
  beforeCp = 300,
  afterCp = 300,
  winDrop = 0,
  centipawnLoss = 0,
  san = 'Nf3',
  uci = 'g1f3',
  bestMoveUci = 'g1f3',
  profile = null
} = {}) {
  return {
    ply,
    color,
    san,
    uci,
    prevFen: '8/8/8/8/8/8/8/8 w - - 0 1',
    fen: '8/8/8/8/8/8/8/8 b - - 0 1',
    classification: {
      type,
      beforeCp,
      afterCp,
      winDrop,
      centipawnLoss,
      bestMoveUci,
      ...(profile ? { profile } : {})
    }
  };
}

function game({
  id,
  date = '2026.01.01',
  result = '1-0',
  records = [],
  username = 'Player',
  white = 'Player',
  black = 'Rival',
  timeControl = '300+3',
  pgn = '',
  profile = null
} = {}) {
  return {
    id,
    title: id,
    username,
    importSource: 'lichess',
    review: {
      headers: { White: white, Black: black, Date: date, Result: result, TimeControl: timeControl },
      records,
      pgn,
      ...(profile ? { analysisSettings: { classifierProfile: profile } } : {})
    }
  };
}

function tenMoves({ blunders = 0, inaccuracies = 0, startPly = 0 } = {}) {
  return Array.from({ length: 10 }, (_, index) => {
    if (index < blunders) {
      return record({ ply: startPly + index, type: 'blunder', winDrop: 20, centipawnLoss: 100, san: 'Qh5', uci: 'd1h5' });
    }
    if (index < blunders + inaccuracies) {
      return record({ ply: startPly + index, type: 'inaccuracy', winDrop: 5, centipawnLoss: 50, san: 'Nc3', uci: 'b1c3' });
    }
    return record({ ply: startPly + index });
  });
}

function goldenLibrary() {
  return [
    game({ id: 'g1', date: '2026.01.01', result: '1-0', records: tenMoves({ blunders: 2 }) }),
    game({ id: 'g2', date: '2026.01.02', result: '1/2-1/2', records: tenMoves({ inaccuracies: 2 }) }),
    game({ id: 'g3', date: '2026.01.03', result: '0-1', records: tenMoves() }),
    game({ id: 'g4', date: '2026.01.04', result: '1-0', records: tenMoves() }),
    game({ id: 'g5', date: '2026.01.05', result: '1-0', records: tenMoves() })
  ];
}

function byId(report, id) {
  return report.dimensions.find((dimension) => dimension.id === id);
}

test('golden five-game fixture produces the fixed dimension scores', () => {
  const report = buildDnaReport(goldenLibrary(), {});
  assert.equal(report.games, 5);
  assert.equal(report.identifiedGames, 5);
  assert.equal(report.labelSource, 'stored-classification');

  const blunders = byId(report, 'blunders');
  assert.deepEqual(
    { score: blunders.score, band: blunders.band, sample: blunders.sample },
    { score: 83, band: 'steady', sample: { games: 5, moves: 50 } }
  );

  const opening = byId(report, 'opening');
  assert.deepEqual(
    { score: opening.score, band: opening.band, sample: opening.sample },
    { score: 75, band: 'steady', sample: { games: 5, moves: 50 } }
  );

  const tactics = byId(report, 'tactics');
  assert.deepEqual(
    { score: tactics.score, band: tactics.band, sample: tactics.sample },
    { score: 97, band: 'strength', sample: { games: 5, moves: 50 } }
  );

  const conversion = byId(report, 'conversion');
  assert.deepEqual(
    { score: conversion.score, band: conversion.band, sample: conversion.sample },
    { score: 66, band: 'watch', sample: { games: 5, moves: 50 } }
  );

  const clock = byId(report, 'clock');
  assert.equal(clock.score, null);
  assert.equal(clock.band, 'insufficient');
  assert.equal(clock.sample.games, 0);

  for (const dimension of report.dimensions) {
    assert.equal(dimension.source, 'local');
    assert.ok(dimension.caveats.length > 0);
    assert.ok(dimension.evidence.length <= 3);
    assert.equal(dimension.labelSource, 'stored-classification');
  }
});

test('conversion caveat is honest and no endgame sub-measure is invented without a final FEN', () => {
  const report = buildDnaReport(goldenLibrary());
  const conversion = byId(report, 'conversion');

  assert.equal(conversion.label, 'Conversion');
  assert.match(
    conversion.caveats.join(' '),
    /win share after reaching \+200 cp; not an endgame measure/
  );
  assert.match(conversion.caveats.join(' '), /Final FEN piece count is not available/);
  assert.equal(conversion.subMeasures, undefined);
});

function endgameLibrary() {
  return goldenLibrary().map((item) => ({
    ...item,
    review: {
      ...item.review,
      // Two kings: a final position with at most ten pieces.
      finalFen: '8/8/8/4k3/8/4K3/8/8 w - - 0 1'
    }
  }));
}

test('a final FEN piece count adds the endgame conversion sub-measure', () => {
  const report = buildDnaReport(endgameLibrary());
  const conversion = byId(report, 'conversion');

  assert.equal(conversion.subMeasures.length, 1);
  assert.match(conversion.caveats.join(' '), /endgame sub-measure below/);

  const endgame = conversion.subMeasures[0];
  assert.equal(endgame.id, 'endgame');
  assert.deepEqual(
    { score: endgame.score, band: endgame.band, sample: endgame.sample },
    { score: 66, band: 'watch', sample: { games: 5, moves: 50 } }
  );
  assert.match(endgame.detail, /3 wins, 1 draw and 1 loss/);
  assert.match(endgame.caveats.join(' '), /at most 10 pieces/);
});

test('trainingProgress and puzzle data never change any DNA score', () => {
  const library = goldenLibrary();
  const base = buildDnaReport(library);
  const withTrainingProgress = buildDnaReport(library, {
    attempts: 999,
    solved: 999,
    streak: 365,
    puzzles: [{ id: 'puzzle-1', correct: false }],
    puzzleHistory: [{ id: 'puzzle-2', seconds: 1 }]
  });

  assert.deepEqual(
    withTrainingProgress.dimensions.map(({ id, score, band, sample }) => ({ id, score, band, sample })),
    base.dimensions.map(({ id, score, band, sample }) => ({ id, score, band, sample }))
  );
  assert.match(
    byId(base, 'tactics').caveats.join(' '),
    /Puzzle practice is tracked separately and never affects DNA scores/
  );
});

test('bands are documented in one config object', () => {
  assert.deepEqual(DNA_CONFIG.blunders.per100, { strength: 3, steady: 6, watch: 10 });
  assert.deepEqual(DNA_CONFIG.opening.errorPer100, { strength: 5, steady: 9, watch: 14 });
  assert.deepEqual(DNA_CONFIG.conversion.winShare, { strength: 0.85, steady: 0.72, watch: 0.60 });
  assert.equal(DNA_CONFIG.conversion.endgameMaxPieces, 10);
  assert.deepEqual(DNA_CONFIG.clock.errorGap, { strength: 0.05, steady: 0.12, watch: 0.22 });
  assert.deepEqual(DNA_CONFIG.tactics.successShare, { strength: 0.75, steady: 0.60, watch: 0.45 });
  assert.deepEqual(CHESSCOM_EDGES, { inaccuracy: 4, mistake: 6, blunder: 14 });
  assert.deepEqual(CHESSCOM_BOOK, { maxPly: 10, maxCentipawnLoss: 20 });
});

function clockPgn(values) {
  return values.map((value, index) => `${index % 2 === 0 ? `${index / 2 + 1}. ` : ''}Nf3 {[%clk ${value}]}`).join(' ');
}

function clockGame({ id, date = '2026.01.01', comments = 10 }) {
  const values = [
    ...Array.from({ length: 8 }, () => '0:00:50'),
    '0:04:00',
    '0:04:00'
  ].slice(0, comments);
  const records = Array.from({ length: 10 }, (_, index) => record({
    ply: index,
    type: index < 2 ? 'blunder' : 'best',
    beforeCp: 0,
    afterCp: 0,
    winDrop: index < 2 ? 20 : 0,
    centipawnLoss: index < 2 ? 100 : 0,
    san: index < 2 ? 'Qh5' : 'Nf3',
    uci: index < 2 ? 'd1h5' : 'g1f3'
  }));
  return game({ id, date, timeControl: '300+0', records, pgn: clockPgn(values) });
}

function profileLibrary() {
  const profileRecords = tenMoves({ blunders: 2 }).map((entry) => ({
    ...entry,
    classification: { ...entry.classification, profile: 'chesscom' }
  }));
  const profileGames = Array.from({ length: 5 }, (_, index) => game({
    id: `profile-${index + 1}`,
    date: `2026.02.0${index + 1}`,
    records: profileRecords,
    profile: 'chesscom'
  }));
  const storedGames = Array.from({ length: 5 }, (_, index) => game({
    id: `stored-${index + 1}`,
    date: `2026.03.0${index + 1}`,
    records: tenMoves()
  }));
  return [...profileGames, ...storedGames];
}

test('clock dimension reports the pressure-error gap only when clocks align', () => {
  const report = buildDnaReport(Array.from({ length: 5 }, (_, index) => clockGame({ id: `clock-${index + 1}` })), {});
  const clock = byId(report, 'clock');
  assert.deepEqual(
    { score: clock.score, band: clock.band, sample: clock.sample },
    { score: 42, band: 'weakness', sample: { games: 5, moves: 50 } }
  );
  assert.equal(clock.confidence, 'low');
  assert.equal(clock.evidence.length, 3);
  assert.match(clock.detail, /25\.0%/);
});

test('a partial clock PGN is insufficient instead of shifting stamps', () => {
  const report = buildDnaReport(Array.from({ length: 5 }, (_, index) => clockGame({ id: `short-${index + 1}`, comments: 9 })), {});
  const clock = byId(report, 'clock');
  assert.equal(clock.score, null);
  assert.equal(clock.band, 'insufficient');
  assert.equal(clock.sample.games, 0);
  assert.equal(clock.sample.moves, 0);
  assert.equal(clock.evidence.length, 0);
});

test('Chess.com profile labels are used alone and never averaged with stored labels', () => {
  const report = buildDnaReport(profileLibrary(), {});
  assert.equal(report.labelSource, 'chesscom-profile');
  assert.equal(report.scoredGames, 5);
  const blunders = byId(report, 'blunders');
  assert.equal(blunders.score, 23);
  assert.equal(blunders.band, 'weakness');
  assert.deepEqual(blunders.sample, { games: 5, moves: 50 });
  assert.ok(blunders.evidence.every((item) => item.label === 'blunder'));
  assert.ok(report.dimensions.every((dimension) => dimension.labelSource === 'chesscom-profile'));
});

test('fewer than five games leaves a dimension insufficient', () => {
  const report = buildDnaReport(goldenLibrary().slice(0, 4), {});
  const blunders = byId(report, 'blunders');
  assert.equal(blunders.score, null);
  assert.equal(blunders.band, 'insufficient');
  assert.deepEqual(blunders.sample, { games: 4, moves: 40 });
  assert.equal(blunders.confidence, 'low');
});

test('fewer than forty moves leaves a dimension insufficient', () => {
  const library = [8, 8, 8, 8, 7].map((count, index) => game({
    id: `short-moves-${index + 1}`,
    records: tenMoves().slice(0, count)
  }));
  const report = buildDnaReport(library, {});
  const blunders = byId(report, 'blunders');
  assert.equal(blunders.sample.games, 5);
  assert.equal(blunders.sample.moves, 39);
  assert.equal(blunders.score, null);
  assert.equal(blunders.band, 'insufficient');
});

test('a game without a matching username contributes no evidence', () => {
  const report = buildDnaReport([
    game({ id: 'stranger', username: 'Someone', white: 'Player', records: tenMoves({ blunders: 5 }) })
  ], {});
  assert.equal(report.games, 1);
  assert.equal(report.identifiedGames, 0);
  assert.equal(report.scoredGames, 0);
  for (const dimension of report.dimensions) {
    assert.equal(dimension.score, null);
    assert.equal(dimension.band, 'insufficient');
    assert.deepEqual(dimension.evidence, []);
  }
});

function trendLibrary({ older = 3, newer = 10 } = {}) {
  const oldGames = Array.from({ length: older }, (_, index) => game({
    id: `old-${index + 1}`,
    date: `2026.01.${String(index + 1).padStart(2, '0')}`,
    records: tenMoves({ blunders: 10 })
  }));
  const newGames = Array.from({ length: newer }, (_, index) => game({
    id: `new-${index + 1}`,
    date: `2026.02.${String(index + 1).padStart(2, '0')}`,
    records: tenMoves()
  }));
  // Deliberately oldest-first: the report must order by PGN Date, not array order.
  return [...oldGames, ...newGames];
}

test('trend compares the newest ten dated games with the rest, not array order', () => {
  const report = buildDnaReport(trendLibrary(), {});
  const blunders = byId(report, 'blunders');
  assert.equal(blunders.trend.comparable, true);
  assert.deepEqual(blunders.trend.recent, { games: 10, moves: 100, score: 100 });
  assert.deepEqual(blunders.trend.rest, { games: 3, moves: 30, score: 0 });
  assert.equal(blunders.trend.delta, 100);
  assert.match(blunders.trend.note, /Last 10 dated games versus the 3 before them/);
});

test('trend needs at least three dated games in each window', () => {
  const report = buildDnaReport(trendLibrary({ older: 2, newer: 10 }), {});
  const blunders = byId(report, 'blunders');
  assert.equal(blunders.trend.comparable, false);
  assert.match(blunders.trend.note, /10 recent and 2 earlier/);
});

test('undated games are excluded from the date trend', () => {
  const library = trendLibrary({ older: 4, newer: 10 }).map((item, index) => index === 0
    ? { ...item, review: { ...item.review, headers: { ...item.review.headers, Date: '????.??.??' } } }
    : item);
  const report = buildDnaReport(library, {});
  const blunders = byId(report, 'blunders');
  assert.equal(blunders.trend.comparable, true);
  assert.equal(blunders.trend.recent.games, 10);
  assert.equal(blunders.trend.rest.games, 3);
  assert.equal(blunders.trend.delta, 100);
});
