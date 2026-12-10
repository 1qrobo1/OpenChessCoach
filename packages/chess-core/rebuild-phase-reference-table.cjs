const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { reviewGame } = require('../../apps/api/src/review');
const { analyzeBatch, engineStatus, shutdown } = require('../../apps/api/src/engine');
const { summarizePhaseCpl } = require('../../apps/api/src/rating-phase');
const { app } = require('../../apps/api/src/server');

const DATA_DIRECTORY = path.join(__dirname, 'data');
const INPUT_CANDIDATES = [
  'rating-pilot-rapid-2400-per-move-results.jsonl',
  'rating-pilot-rapid-2400-results.jsonl',
  'rating-pilot-rapid-2400-phase-results.jsonl',
  'rating-pilot-rapid-2400-per-move-phase-results.jsonl'
];
const REFERENCE_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-phase-reference.json');
const LOOKUP_OUTPUT = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-2400-phase-lookup.json');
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
  { game: 'Game 1: fixture-player-one vs Kalrav_OP', gameId: '184162913840', white: { name: 'fixture-player-one', rating: 1184, estimate: [1700, 1700] }, black: { name: 'Kalrav_OP', rating: 1161, estimate: [1800, 1800] } },
  { game: 'Game 2: nityam19 vs fixture-player-one', gameId: '184269272974', white: { name: 'nityam19', rating: 1145, estimate: [1600, 1700] }, black: { name: 'fixture-player-one', rating: 1139, estimate: [1700, 1800] } },
  { game: 'Game 3: fixture-player-one vs KBNAIDU', white: { name: 'fixture-player-one', rating: 1155, estimate: [500, 500] }, black: { name: 'KBNAIDU', rating: 1152, estimate: [400, 400] } },
  { game: 'Game 4: fixture-player-one vs Sarkogian2', white: { name: 'fixture-player-one', rating: 1201, estimate: [1350, 1350] }, black: { name: 'Sarkogian2', rating: 1165, estimate: [650, 650] } }
];



function poolAdjacentViolators(points) {
  const pools = [];
  for (const point of points) {
    pools.push({ start: point, end: point, weight: point.samples, value: point.meanCpl });
    while (pools.length > 1 && pools[pools.length - 2].value < pools[pools.length - 1].value) {
      const right = pools.pop();
      const left = pools.pop();
      const weight = left.weight + right.weight;
      pools.push({ start: left.start, end: right.end, weight, value: (left.value * left.weight + right.value * right.weight) / weight });
    }
  }
  return pools.flatMap((pool) => {
    const value = Number(pool.value.toFixed(2));
    return Array.from({ length: pool.end.index - pool.start.index + 1 }, () => value);
  });
}

async function readLatestRows(file) {
  const latest = new Map();
  const lines = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.gameId) latest.set(row.gameId, row);
  }
  return [...latest.values()].filter((row) => row.status === 'completed');
}

function buildPhaseLookup(rows) {
  const bandStats = BANDS.map((band, index) => {
    const players = rows.flatMap((row) => ['white', 'black'].map((color) => row[color]))
      .filter((player) => player.rating >= band.min && player.rating <= band.max && Number.isFinite(player.phaseAdjustedAverageCpl));
    const values = players.map((player) => player.phaseAdjustedAverageCpl).sort((a, b) => a - b);
    const percentile = (p) => values.length ? Number(values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))].toFixed(2)) : null;
    return {
      ratingBand: band.label,
      ratingRange: [band.min, band.max],
      ratingMidpoint: (band.min + band.max) / 2,
      playerGameSamples: players.length,
      distinctGames: rows.filter((row) => ['white', 'black'].some((color) => row[color].rating >= band.min && row[color].rating <= band.max)).length,
      meanPhaseAdjustedCpl: values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : null,
      medianPhaseAdjustedCpl: values.length ? Number(((values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2).toFixed(2)) : null,
      meanWholeGameCpl: players.length ? Number((players.reduce((sum, player) => sum + player.averageCpl, 0) / players.length).toFixed(2)) : null,
      meanMovesExcluded: players.length ? Number((players.reduce((sum, player) => sum + player.phaseExcludedMoves, 0) / players.length).toFixed(2)) : null,
      p10: percentile(0.1), p25: percentile(0.25), p75: percentile(0.75), p90: percentile(0.9),
      min: values.length ? values[0] : null,
      max: values.length ? values[values.length - 1] : null,
      index
    };
  });
  const populated = bandStats.filter((band) => band.meanPhaseAdjustedCpl !== null);
  const fitted = poolAdjacentViolators(populated.map((band, index) => ({ ...band, index, meanCpl: band.meanPhaseAdjustedCpl, samples: band.playerGameSamples })));
  const lookupKnots = populated.map((band, index) => ({
    ratingBand: band.ratingBand,
    ratingMidpoint: band.ratingMidpoint,
    observedMeanCpl: band.meanPhaseAdjustedCpl,
    monotoneFitMeanCpl: fitted[index],
    playerGameSamples: band.playerGameSamples
  }));
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: 'pilot-phase-weighted',
    dataSource: path.basename(INPUT_PATH),
    sample: { totalGames: rows.length, completedGames: rows.length, failedGames: 0 },
    review: { metric: 'mean per-game phase-adjusted player CPL' },
    ratingBands: bandStats.map(({ index, ...band }) => band),
    lookupKnots,
    referenceValidation: [],
    limitations: ['Rapid-only pilot; phase weighting excludes merged low-tension ranges.']
  };
}

function inverseCpl(averageCpl, knots) {
  const points = knots.map(({ ratingMidpoint, monotoneFitMeanCpl }) => ({ rating: ratingMidpoint, cpl: monotoneFitMeanCpl }));
  if (!points.length || !Number.isFinite(Number(averageCpl))) return { estimatedRating: null, bound: 'unmapped' };
  if (averageCpl > points[0].cpl) return { estimatedRating: null, bound: 'below-800', edgeRating: 800 };
  if (averageCpl < points[points.length - 1].cpl) return { estimatedRating: null, bound: 'above-2399', edgeRating: 2399 };
  for (let index = 0; index < points.length - 1; index += 1) {
    const left = points[index];
    const right = points[index + 1];
    if (averageCpl > left.cpl || averageCpl < right.cpl) continue;
    if (left.cpl === right.cpl) {
      const plateau = points.filter((point) => point.cpl === averageCpl);
      return { estimatedRating: Math.round((plateau[0].rating + plateau[plateau.length - 1].rating) / 2), bound: null };
    }
    const fraction = (left.cpl - averageCpl) / (left.cpl - right.cpl);
    return { estimatedRating: Math.round(left.rating + fraction * (right.rating - left.rating)), bound: null };
  }
  const exact = points.find((point) => point.cpl === averageCpl);
  return { estimatedRating: exact ? Math.round(exact.rating) : null, bound: exact ? null : 'unmapped', edgeRating: exact ? undefined : null };
}

function storedCpl(referenceData, reference, color) {
  const validation = referenceData.referenceValidation || [];
  const item = validation.find((entry) => reference.gameId
    ? String(entry.gameId || '') === reference.gameId
    : entry.game === reference.game || entry.game === reference.game.replace(/^Game [1-4]: /, ''));
  const side = item?.[color];
  if (!side || side.name !== reference[color].name) return null;
  const value = Number(side.phaseAdjustedAverageCpl ?? side.averageCpl);
  return Number.isFinite(value) ? value : null;
}

function pgnHeader(pgn, tag) {
  const match = String(pgn).match(new RegExp(`^\\[${tag} "([^"]*)"\\]`, 'mi'));
  return match?.[1] || '';
}

async function fetchPgnByGameId(gameId) {
  const metadataResponse = await fetch(`https://www.chess.com/callback/live/game/${encodeURIComponent(gameId)}`, {
    headers: { 'User-Agent': 'OpenChessCoach reference validation' }
  });
  if (!metadataResponse.ok) throw new Error(`Chess.com game ${gameId} request failed (${metadataResponse.status})`);
  const payload = await metadataResponse.json();
  const game = payload.game || payload.body?.game;
  const headers = game?.pgnHeaders;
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
    const target = (data.games || []).find((item) => String(item.url || '').split('/').filter(Boolean).pop() === String(gameId));
    if (!target?.pgn) throw new Error(`Game ${gameId} was not present in ${headers.White}'s ${year}.${month} imported archive`);
    return target.pgn;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function matchesReference(pgn, reference) {
  return pgnHeader(pgn, 'White').toLowerCase() === reference.white.name.toLowerCase() &&
    pgnHeader(pgn, 'Black').toLowerCase() === reference.black.name.toLowerCase();
}

function identifyReference(pgn) {
  return REFERENCES.slice(2).find((reference) => matchesReference(pgn, reference));
}

function formatRating(estimate) {
  if (Number.isFinite(estimate.estimatedRating)) return String(estimate.estimatedRating);
  if (estimate.bound === 'below-800') return '<800';
  if (estimate.bound === 'above-2399') return '>2399';
  return 'N/A';
}

function inRange(estimated, range) {
  const value = Number.isFinite(estimated.estimatedRating) ? estimated.estimatedRating : estimated.edgeRating;
  return Number.isFinite(value) && value >= range[0] - 150 && value <= range[1] + 150 ? 'yes' : 'no';
}

function printTable(rows) {
  const headers = ['Player', 'Real Elo', 'Chess.com estimate', 'New lookup estimate', 'Within ±150?'];
  const values = rows.map((row) => [row.player, String(row.rating), `${row.estimate[0]}${row.estimate[0] === row.estimate[1] ? '' : `-${row.estimate[1]}`}`, row.lookup, row.within]);
  const widths = headers.map((header, index) => Math.max(header.length, ...values.map((row) => row[index].length)));
  const line = (row) => `| ${row.map((cell, index) => cell.padEnd(widths[index])).join(' | ')} |`;
  const separator = `|-${widths.map((width) => '-'.repeat(width)).join('-|-')}-|`;
  console.log([line(headers), separator, ...values.map(line)].join('\n'));
}

let INPUT_PATH;

async function main() {
  INPUT_PATH = INPUT_CANDIDATES.map((name) => path.join(DATA_DIRECTORY, name)).find((file) => fs.existsSync(file));
  if (!INPUT_PATH) throw new Error(`No 2400-move result file found; checked ${INPUT_CANDIDATES.join(', ')}`);

  const rows = await readLatestRows(INPUT_PATH);
  if (!rows.length) throw new Error(`No completed rows in ${path.basename(INPUT_PATH)}`);
  const lookup = buildPhaseLookup(rows);
  fs.writeFileSync(LOOKUP_OUTPUT, JSON.stringify(lookup, null, 2));

  let referenceData = { referenceValidation: [] };
  if (fs.existsSync(REFERENCE_PATH)) referenceData = JSON.parse(fs.readFileSync(REFERENCE_PATH, 'utf8'));

  const cplByGame = new Map();
  for (const reference of REFERENCES) {
    const values = {};
    for (const color of ['white', 'black']) values[color] = storedCpl(referenceData, reference, color);
    cplByGame.set(reference.game, values);
  }

  const needReviews = REFERENCES.filter((reference) => {
    const values = cplByGame.get(reference.game);
    return values.white === null || values.black === null;
  });
  if (needReviews.length) {
    const pgnsByGame = new Map();
    const idsToFetch = new Set(needReviews.flatMap((reference) => reference.gameId ? [reference.gameId] : []));
    if (needReviews.some((reference) => !reference.gameId)) {
      ['184313033620', '184330861686', '184313699910'].forEach((gameId) => idsToFetch.add(gameId));
    }
    for (const gameId of idsToFetch) {
      const pgn = await fetchPgnByGameId(gameId);
      const reference = identifyReference(pgn);
      if (reference && needReviews.includes(reference)) pgnsByGame.set(reference.game, pgn);
    }
    const missing = needReviews.filter((reference) => !pgnsByGame.has(reference.game));
    if (missing.length) throw new Error(`Supplied game IDs did not identify: ${missing.map((reference) => reference.game.replace(/^Game [1-4]: /, '')).join(', ')}`);

    if (!engineStatus().available) throw new Error(`Stockfish unavailable: ${engineStatus().path}`);
    for (const reference of needReviews) {
      const review = await reviewGame(pgnsByGame.get(reference.game), 14, analyzeBatch);
      const perMoveCpl = review.records.map((record) => ({
        moveNumber: record.moveNumber,
        color: record.color,
        centipawnLoss: Number(record.classification.centipawnLoss || 0),
        isBook: record.classification.type === 'book'
      }));
      const summary = summarizePhaseCpl(perMoveCpl);
      const values = cplByGame.get(reference.game);
      values.white = summary.players.w.averageCpl;
      values.black = summary.players.b.averageCpl;
    }
  }

  const outputRows = [];
  for (const reference of REFERENCES) {
    const values = cplByGame.get(reference.game);
    for (const color of ['white', 'black']) {
      const cpl = values[color];
      const estimate = inverseCpl(cpl, lookup.lookupKnots);
      outputRows.push({
        player: reference[color].name,
        rating: reference[color].rating,
        estimate: reference[color].estimate,
        lookup: cpl === null ? 'PGN required' : formatRating(estimate),
        within: cpl === null ? 'no' : inRange(estimate, reference[color].estimate)
      });
    }
  }
  printTable(outputRows);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => shutdown());
