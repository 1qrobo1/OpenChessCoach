const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { cplMoveAccuracy, summarizeCplAccuracy } = require('./src');
const { reviewGame } = require('../../apps/api/src/review');
const { analyzeBatch, engineStatus, shutdown } = require('../../apps/api/src/engine');
const { app } = require('../../apps/api/src/server');

const DATA_DIRECTORY = path.join(__dirname, 'data');
const INPUT_CANDIDATES = [
  'rating-pilot-rapid-2400-per-move-results.jsonl',
  'rating-pilot-rapid-2400-results.jsonl',
  'rating-pilot-rapid-2400-phase-results.jsonl',
  'rating-pilot-rapid-2400-per-move-phase-results.jsonl'
];

const LOOKUP_OUTPUT = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-2400-accuracy-lookup.json');
const REFERENCE_OUTPUT = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-2400-accuracy-reference.json');
const REFERENCE_GAME_IDS = ['184162913840', '184269272974', '184313033620', '184330861686', '184313699910'];
const BANDS = [
  { label: '800-999', min: 800, max: 999 },
  { label: '1000-1199', min: 1000, max: 1199 },
  { label: '1200-1399', min: 1200, max: 1399 },
  { label: '1400-1599', min: 1400, max: 1599 },
  { label: '1600-1799', min: 1600, max: 1799 },
  { label: '1800-1999', min: 1800, max: 1999 },
  { label: '2000-2199', min: 2000, max: 2199 },
  { label: '2200-2399', min: 2200, max: 2399 }
];
const REFERENCES = [
  { gameId: '184162913840', game: 'Game 1: fixture-player-one vs Kalrav_OP', white: { name: 'fixture-player-one', rating: 1184, estimate: [1700, 1700] }, black: { name: 'Kalrav_OP', rating: 1161, estimate: [1800, 1800] } },
  { gameId: '184269272974', game: 'Game 2: nityam19 vs fixture-player-one', white: { name: 'nityam19', rating: 1145, estimate: [1600, 1700] }, black: { name: 'fixture-player-one', rating: 1139, estimate: [1700, 1800] } },
  { game: 'Game 3: fixture-player-one vs KBNAIDU', white: { name: 'fixture-player-one', rating: 1155, estimate: [500, 500] }, black: { name: 'KBNAIDU', rating: 1152, estimate: [400, 400] } },
  { game: 'Game 4: fixture-player-one vs Sarkogian2', white: { name: 'fixture-player-one', rating: 1201, estimate: [1350, 1350] }, black: { name: 'Sarkogian2', rating: 1165, estimate: [650, 650] } }
];

function playerGameAccuracy(perMoveCpl, color) {
  const moves = perMoveCpl
    .filter((move) => move.color === color && !move.isBook && Number.isFinite(Number(move.centipawnLoss)))
    .map((move) => ({ type: 'move', cplAccuracy: cplMoveAccuracy(Number(move.centipawnLoss)) }));
  return summarizeCplAccuracy(moves);
}

async function loadLatestCompletedRows(file) {
  const latestByGame = new Map();
  const input = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });
  for await (const line of input) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.gameId) latestByGame.set(row.gameId, row);
  }
  return [...latestByGame.values()].filter((row) => row.status === 'completed');
}

function pgnHeader(pgn, tag) {
  const match = String(pgn).match(new RegExp(`^\\[${tag} "([^"]*)"\\]`, 'mi'));
  return match?.[1] || '';
}

async function fetchPgnByGameId(gameId) {
  const metadataResponse = await fetch(`https://www.chess.com/callback/live/game/${encodeURIComponent(gameId)}`, {
    headers: { 'User-Agent': 'OpenChessCoach accuracy validation' }
  });
  if (!metadataResponse.ok) throw new Error(`Chess.com game ${gameId} request failed (${metadataResponse.status})`);
  const payload = await metadataResponse.json();
  const headers = (payload.game || payload.body?.game)?.pgnHeaders;
  const [year, month] = String(headers?.Date || '').split('.');
  if (!headers?.White || !year || !month) throw new Error(`Chess.com game ${gameId} response lacked player/date headers`);

  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const endpoint = `http://127.0.0.1:${server.address().port}/api/import/chesscom/${encodeURIComponent(headers.White)}?year=${year}&month=${Number(month)}&gameId=${encodeURIComponent(gameId)}&max=50`;
    const response = await fetch(endpoint);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Chess.com monthly import failed (${response.status})`);
    const target = (data.games || []).find((game) => String(game.url || '').split('/').filter(Boolean).pop() === String(gameId));
    if (!target?.pgn) throw new Error(`Game ${gameId} was not present in ${headers.White}'s ${year}.${month} imported archive`);
    return target.pgn;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function referenceForPgn(pgn) {
  const white = pgnHeader(pgn, 'White').toLowerCase();
  const black = pgnHeader(pgn, 'Black').toLowerCase();
  return REFERENCES.find((reference) =>
    reference.white.name.toLowerCase() === white && reference.black.name.toLowerCase() === black);
}

function poolAdjacentViolatorsIncreasing(points) {
  const pools = [];
  for (const point of points) {
    pools.push({ start: point, end: point, weight: point.samples, value: point.meanAccuracy });
    while (pools.length > 1 && pools[pools.length - 2].value > pools[pools.length - 1].value) {
      const right = pools.pop();
      const left = pools.pop();
      const weight = left.weight + right.weight;
      pools.push({
        start: left.start,
        end: right.end,
        weight,
        value: (left.value * left.weight + right.value * right.weight) / weight
      });
    }
  }
  return pools.flatMap((pool) => Array.from(
    { length: pool.end.index - pool.start.index + 1 },
    () => Number(pool.value.toFixed(2))
  ));
}

function buildAccuracyLookup(rows, inputFile) {
  const perPlayer = rows.flatMap((row) => ['white', 'black'].map((side) => {
    const color = side === 'white' ? 'w' : 'b';
    return {
      gameId: row.gameId,
      rating: Number(row[side]?.rating),
      accuracy: playerGameAccuracy(row.perMoveCpl || [], color)
    };
  })).filter((player) => Number.isFinite(player.rating) && Number.isFinite(player.accuracy));

  const bandStats = BANDS.map((band, index) => {
    const players = perPlayer.filter((player) => player.rating >= band.min && player.rating <= band.max);
    const values = players.map((player) => player.accuracy).sort((a, b) => a - b);
    const percentile = (p) => values.length
      ? Number(values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))].toFixed(2))
      : null;
    return {
      ratingBand: band.label,
      ratingRange: [band.min, band.max],
      ratingMidpoint: (band.min + band.max) / 2,
      playerGameSamples: players.length,
      distinctGames: new Set(players.map((player) => player.gameId)).size,
      meanAccuracy: values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : null,
      medianAccuracy: values.length
        ? Number(((values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2).toFixed(2))
        : null,
      p10: percentile(0.1),
      p25: percentile(0.25),
      p75: percentile(0.75),
      p90: percentile(0.9),
      min: values.length ? values[0] : null,
      max: values.length ? values[values.length - 1] : null,
      index
    };
  });
  const populated = bandStats.filter((band) => band.meanAccuracy !== null);
  const fitted = poolAdjacentViolatorsIncreasing(populated.map((band, index) => ({
    ...band,
    index,
    meanAccuracy: band.meanAccuracy,
    samples: band.playerGameSamples
  })));
  const lookupKnots = populated.map((band, index) => ({
    ratingBand: band.ratingBand,
    ratingMidpoint: band.ratingMidpoint,
    observedMeanAccuracy: band.meanAccuracy,
    monotoneFitMeanAccuracy: fitted[index],
    playerGameSamples: band.playerGameSamples
  }));
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: 'pilot-accuracy',
    dataSource: path.basename(inputFile),
    sample: { totalGames: rows.length, completedGames: rows.length, playerGameSamples: perPlayer.length },
    review: { metric: 'mean per-game player CPL accuracy', formula: 'existing cplMoveAccuracy; averaged over non-book moves' },
    lookupMethod: {
      bucketBy: 'actual individual Lichess player rating',
      ratingBucketWidth: 200,
      rawStatistic: 'mean of per-game player CPL accuracy',
      inverse: 'weighted pool-adjacent-violators fit constrained to non-decreasing accuracy as rating rises, then linear interpolation between rating-band midpoints',
      outsideRange: 'do not extrapolate; return below-800 or above-2399'
    },
    ratingBands: bandStats.map(({ index, ...band }) => band),
    lookupKnots,
    referenceValidation: []
  };
}



function invertAccuracy(accuracy, knots) {
  const points = knots.map(({ ratingMidpoint, monotoneFitMeanAccuracy }) => ({
    rating: ratingMidpoint,
    accuracy: monotoneFitMeanAccuracy
  }));
  if (!points.length || !Number.isFinite(accuracy)) return { estimatedRating: null, bound: 'unmapped' };
  if (accuracy < points[0].accuracy) return { estimatedRating: null, bound: 'below-800', edgeRating: 800 };
  if (accuracy > points[points.length - 1].accuracy) return { estimatedRating: null, bound: 'above-2399', edgeRating: 2399 };
  for (let index = 0; index < points.length - 1; index += 1) {
    const left = points[index];
    const right = points[index + 1];
    if (accuracy < left.accuracy || accuracy > right.accuracy) continue;
    if (left.accuracy === right.accuracy) {
      const plateau = points.filter((point) => point.accuracy === accuracy);
      return { estimatedRating: Math.round((plateau[0].rating + plateau[plateau.length - 1].rating) / 2), bound: null };
    }
    const fraction = (accuracy - left.accuracy) / (right.accuracy - left.accuracy);
    return { estimatedRating: Math.round(left.rating + fraction * (right.rating - left.rating)), bound: null };
  }
  const exact = points.find((point) => point.accuracy === accuracy);
  return { estimatedRating: exact ? Math.round(exact.rating) : null, bound: exact ? null : 'unmapped', edgeRating: null };
}

function displayEstimate(result) {
  if (Number.isFinite(result.estimatedRating)) return String(result.estimatedRating);
  if (result.bound === 'below-800') return '<800';
  if (result.bound === 'above-2399') return '>2399';
  return 'N/A';
}

function withinRange(result, estimateRange) {
  const value = result.estimatedRating;
  return Number.isFinite(value) && value >= estimateRange[0] - 150 && value <= estimateRange[1] + 150 ? 'yes' : 'no';
}

function printTable(rows) {
  const headers = ['Player', 'Real Elo', 'Chess.com estimate', 'New lookup estimate', 'Within ±150?'];
  const values = rows.map((row) => [
    row.player,
    String(row.rating),
    `${row.estimate[0]}${row.estimate[0] === row.estimate[1] ? '' : `-${row.estimate[1]}`}`,
    row.lookup,
    row.within
  ]);
  const widths = headers.map((header, index) => Math.max(header.length, ...values.map((row) => row[index].length)));
  const line = (row) => `| ${row.map((cell, index) => cell.padEnd(widths[index])).join(' | ')} |`;
  const separator = `|-${widths.map((width) => '-'.repeat(width)).join('-|-')}-|`;
  console.log([line(headers), separator, ...values.map(line)].join('\n'));
}

async function main() {
  const inputPath = INPUT_CANDIDATES.map((name) => path.join(DATA_DIRECTORY, name)).find((file) => fs.existsSync(file));
  if (!inputPath) throw new Error(`No pilot per-move result file found; checked ${INPUT_CANDIDATES.join(', ')}`);
  const rows = await loadLatestCompletedRows(inputPath);
  if (!rows.length) throw new Error(`No completed games in ${path.basename(inputPath)}`);
  const withoutPerMoveCpl = rows.filter((row) => !Array.isArray(row.perMoveCpl)).length;
  if (withoutPerMoveCpl) throw new Error(`${withoutPerMoveCpl} completed games lack stored per-move CPL`);

  const lookup = buildAccuracyLookup(rows, inputPath);
  const pgnsByReference = new Map();
  for (const gameId of REFERENCE_GAME_IDS) {
    const pgn = await fetchPgnByGameId(gameId);
    const reference = referenceForPgn(pgn);
    if (reference && !pgnsByReference.has(reference.game)) pgnsByReference.set(reference.game, { gameId, pgn });
  }
  const missing = REFERENCES.filter((reference) => !pgnsByReference.has(reference.game));
  if (missing.length) throw new Error(`Supplied game IDs did not identify: ${missing.map((reference) => reference.game).join('; ')}`);
  if (!engineStatus().available) throw new Error(`Stockfish unavailable: ${engineStatus().path}`);

  const referenceValidation = [];
  const outputRows = [];
  for (const reference of REFERENCES) {
    const { gameId, pgn } = pgnsByReference.get(reference.game);
    const review = await reviewGame(pgn, 14, analyzeBatch);
    const perMoveCpl = review.records.map((record) => ({
      ply: record.ply,
      moveNumber: record.moveNumber,
      color: record.color,
      centipawnLoss: Number(record.classification.centipawnLoss || 0),
      cplAccuracy: Number(record.classification.cplAccuracy),
      isBook: record.classification.type === 'book'
    }));
    const sides = {};
    for (const color of ['white', 'black']) {
      const sideKey = color === 'white' ? 'w' : 'b';
      const accuracy = Number(review.summaries[sideKey].cplAccuracy);
      const estimate = invertAccuracy(accuracy, lookup.lookupKnots);
      sides[color] = { name: reference[color].name, rating: reference[color].rating, cplAccuracy: accuracy, ...estimate };
      outputRows.push({
        player: reference[color].name,
        rating: reference[color].rating,
        estimate: reference[color].estimate,
        lookup: displayEstimate(estimate),
        within: withinRange(estimate, reference[color].estimate)
      });
    }
    referenceValidation.push({ game: reference.game, gameId, timeControl: review.headers.TimeControl, white: sides.white, black: sides.black, perMoveCpl });
  }

  lookup.referenceValidation = referenceValidation.map(({ perMoveCpl: _perMoveCpl, ...entry }) => entry);
  fs.writeFileSync(LOOKUP_OUTPUT, JSON.stringify(lookup, null, 2));
  fs.writeFileSync(REFERENCE_OUTPUT, JSON.stringify({ generatedAt: new Date().toISOString(), referenceValidation }, null, 2));
  printTable(outputRows);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => shutdown());
