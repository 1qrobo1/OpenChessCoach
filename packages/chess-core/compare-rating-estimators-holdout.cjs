const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { cplMoveAccuracy, summarizeCplAccuracy } = require('./src');
const { summarizePhaseCpl } = require('../../apps/api/src/rating-phase');

const DATA_DIRECTORY = path.join(__dirname, 'data');
const INPUT_CANDIDATES = [
  'rating-pilot-rapid-2400-per-move-results.jsonl',
  'rating-pilot-rapid-2400-results.jsonl',
  'rating-pilot-rapid-2400-phase-results.jsonl',
  'rating-pilot-rapid-2400-per-move-phase-results.jsonl'
];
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
const SEED = 20260928;
const CANDIDATES = [
  { id: 'meanCpl', label: 'Mean CPL', increasing: false },
  { id: 'phaseCpl', label: 'Phase-weighted CPL', increasing: false },
  { id: 'accuracy', label: 'CPL accuracy', increasing: true }
];

function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function playerAccuracy(moves, color) {
  const scores = moves
    .filter((move) => move.color === color && !move.isBook && Number.isFinite(numeric(move.centipawnLoss)))
    .map((move) => ({ type: 'move', cplAccuracy: cplMoveAccuracy(Number(move.centipawnLoss)) }));
  return summarizeCplAccuracy(scores);
}

function playerMeanCpl(moves, color) {
  const scores = moves
    .filter((move) => move.color === color && !move.isBook && Number.isFinite(numeric(move.centipawnLoss)))
    .map((move) => Number(move.centipawnLoss));
  return scores.length ? Number((scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1)) : null;
}

async function readLatestCompleted(file) {
  const latest = new Map();
  const input = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of input) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.gameId) latest.set(String(row.gameId), row);
  }
  return [...latest.values()].filter((row) => row.status === 'completed');
}

function ratingBandIndex(rating) {
  return BANDS.findIndex((band) => rating >= band.min && rating <= band.max);
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function stratifiedGameSplit(rows) {
  const byBand = new Map(BANDS.map((band) => [band.label, []]));
  for (const row of rows) {
    if (!byBand.has(row.ratingBand)) throw new Error(`Unexpected pilot rating band: ${row.ratingBand}`);
    byBand.get(row.ratingBand).push(row);
  }
  const random = mulberry32(SEED);
  const calibration = [];
  const validation = [];
  const splitCounts = {};
  for (const band of BANDS) {
    const games = byBand.get(band.label);
    for (let index = games.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [games[index], games[swapIndex]] = [games[swapIndex], games[index]];
    }
    const validationCount = games.length > 1 ? Math.max(1, Math.floor(games.length * 0.2)) : 0;
    validation.push(...games.slice(0, validationCount));
    calibration.push(...games.slice(validationCount));
    splitCounts[band.label] = { calibration: games.length - validationCount, validation: validationCount };
  }
  return { calibration, validation, splitCounts };
}

function collectObservations(rows) {
  const observations = [];
  let incomplete = 0;
  for (const row of rows) {
    for (const side of ['white', 'black']) {
      const color = side === 'white' ? 'w' : 'b';
      const rating = numeric(row[side]?.rating);
      const moves = Array.isArray(row.perMoveCpl) ? row.perMoveCpl : [];
      const meanCpl = numeric(row[side]?.averageCpl);
      const phaseCpl = numeric(row[side]?.phaseAdjustedAverageCpl);
      const accuracy = moves.length ? playerAccuracy(moves, color) : null;
      if (rating === null || meanCpl === null || phaseCpl === null || accuracy === null || ratingBandIndex(rating) < 0) {
        incomplete += 1;
        continue;
      }
      observations.push({
        gameId: String(row.gameId),
        playerName: String(row[side]?.name || ''),
        rating,
        ratingBand: BANDS[ratingBandIndex(rating)].label,
        meanCpl,
        phaseCpl,
        accuracy
      });
    }
  }
  return { observations, incomplete };
}

function fitMonotone(points, increasing) {
  const pools = [];
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    pools.push({ start: index, end: index, weight: point.samples, value: point.value });
    while (pools.length > 1) {
      const left = pools[pools.length - 2];
      const right = pools[pools.length - 1];
      const violates = increasing ? left.value > right.value : left.value < right.value;
      if (!violates) break;
      pools.pop();
      pools.pop();
      const weight = left.weight + right.weight;
      pools.push({
        start: left.start,
        end: right.end,
        weight,
        value: (left.value * left.weight + right.value * right.weight) / weight
      });
    }
  }
  const fitted = Array(points.length);
  for (const pool of pools) {
    for (let index = pool.start; index <= pool.end; index += 1) fitted[index] = pool.value;
  }
  return fitted.map((value) => Number(value.toFixed(2)));
}


function fitCandidate(observations, candidate) {
  const bandSamples = BANDS.map(() => []);
  for (const observation of observations) {
    const bandIndex = ratingBandIndex(observation.rating);
    const value = numeric(observation[candidate.id]);
    if (bandIndex >= 0 && value !== null) bandSamples[bandIndex].push(value);
  }
  const points = bandSamples.flatMap((values, index) => values.length ? [{
    ratingBand: BANDS[index].label,
    ratingMidpoint: (BANDS[index].min + BANDS[index].max) / 2,
    samples: values.length,
    value: values.reduce((sum, value) => sum + value, 0) / values.length
  }] : []);
  if (points.length < 2) throw new Error(`Not enough calibration bands for ${candidate.label}`);
  const fitted = fitMonotone(points, candidate.increasing);
  return points.map((point, index) => ({ rating: point.ratingMidpoint, value: fitted[index], band: point.ratingBand }));
}

function predict(metric, knots, increasing) {
  const first = knots[0];
  const last = knots[knots.length - 1];
  if (increasing ? metric < first.value : metric > first.value) return { rating: first.rating, clipped: true };
  if (increasing ? metric > last.value : metric < last.value) return { rating: last.rating, clipped: true };
  for (let index = 0; index < knots.length - 1; index += 1) {
    const left = knots[index];
    const right = knots[index + 1];
    const within = increasing
      ? metric >= left.value && metric <= right.value
      : metric <= left.value && metric >= right.value;
    if (!within) continue;
    if (left.value === right.value) {
      const plateau = knots.filter((point) => point.value === metric);
      return { rating: (plateau[0].rating + plateau[plateau.length - 1].rating) / 2, clipped: false };
    }
    const fraction = (metric - left.value) / (right.value - left.value);
    return { rating: left.rating + fraction * (right.rating - left.rating), clipped: false };
  }
  const exact = knots.find((point) => point.value === metric);
  return { rating: exact?.rating ?? first.rating, clipped: !exact };
}

function fmt(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

function renderTable(headers, rows) {
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map((row) => String(row[index]).length)));
  const line = (row) => `| ${row.map((cell, index) => String(cell).padEnd(widths[index])).join(' | ')} |`;
  const separator = `|-${widths.map((width) => '-'.repeat(width)).join('-|-')}-|`;
  return [line(headers), separator, ...rows.map(line)].join('\n');
}

function audit(rows) {
  const badDepth = rows.filter((row) => Number(row.depth) !== 14 || Number(row.verificationDepth) !== 18).length;
  let meanCplMismatch = 0;
  let phaseCplMismatch = 0;
  let matchingNullPhase = 0;
  let noBookMoveSamples = 0;
  for (const row of rows) {
    const moves = row.perMoveCpl || [];
    const phaseSummary = summarizePhaseCpl(moves);
    for (const [side, color] of [['white', 'w'], ['black', 'b']]) {
      const mean = playerMeanCpl(moves, color);
      if (mean === null) noBookMoveSamples += 1;
      else if (Math.abs(mean - Number(row[side]?.averageCpl)) > 0.11) meanCplMismatch += 1;
      const phase = phaseSummary.players[color].averageCpl;
      const storedPhase = numeric(row[side]?.phaseAdjustedAverageCpl);
      if (phase === null && storedPhase === null) matchingNullPhase += 1;
      else if (phase === null || storedPhase === null || Math.abs(phase - storedPhase) > 0.11) phaseCplMismatch += 1;
    }
  }
  return { badDepth, meanCplMismatch, phaseCplMismatch, matchingNullPhase, noBookMoveSamples };
}

function evaluate(validationObservations, candidate, knots) {
  const results = validationObservations.map((observation) => {
    const estimate = predict(observation[candidate.id], knots, candidate.increasing);
    return {
      ...observation,
      predicted: estimate.rating,
      error: estimate.rating - observation.rating,
      absoluteError: Math.abs(estimate.rating - observation.rating),
      hit: Math.abs(estimate.rating - observation.rating) <= 150,
      clipped: estimate.clipped
    };
  });
  const mae = results.reduce((sum, row) => sum + row.absoluteError, 0) / results.length;
  const bias = results.reduce((sum, row) => sum + row.error, 0) / results.length;
  const hitRate = results.filter((row) => row.hit).length / results.length;
  const clipped = results.filter((row) => row.clipped).length;
  const bandBias = BANDS.map((band) => {
    const subset = results.filter((row) => row.ratingBand === band.label);
    return {
      band: band.label,
      n: subset.length,
      bias: subset.length ? subset.reduce((sum, row) => sum + row.error, 0) / subset.length : null
    };
  });
  return { results, mae, bias, hitRate, clipped, bandBias };
}

async function main() {
  const inputPath = INPUT_CANDIDATES.map((name) => path.join(DATA_DIRECTORY, name)).find((file) => fs.existsSync(file));
  if (!inputPath) throw new Error(`No pilot per-move results file found; checked ${INPUT_CANDIDATES.join(', ')}`);
  const games = await readLatestCompleted(inputPath);
  if (!games.length) throw new Error('No completed pilot games found');

  const auditResult = audit(games);
  const { observations, incomplete } = collectObservations(games);
  const split = stratifiedGameSplit(games);
  const calibrationIds = new Set(split.calibration.map((row) => String(row.gameId)));
  const validationIds = new Set(split.validation.map((row) => String(row.gameId)));
  const calibrationObservations = observations.filter((row) => calibrationIds.has(row.gameId));
  const validationObservations = observations.filter((row) => validationIds.has(row.gameId));
  if (!calibrationObservations.length || !validationObservations.length) throw new Error('The deterministic split produced an empty player sample');

  const candidateResults = CANDIDATES.map((candidate) => {
    const knots = fitCandidate(calibrationObservations, candidate);
    return { candidate, ...evaluate(validationObservations, candidate, knots) };
  });

  const summaryRows = candidateResults.map(({ candidate, results, mae, bias, hitRate, clipped }) => [
    candidate.label,
    results.length,
    fmt(mae, 1),
    fmt(bias, 1),
    `${(hitRate * 100).toFixed(1)}%`,
    clipped
  ]);
  const biasRows = BANDS.map((band, index) => {
    const n = candidateResults[0].bandBias[index].n;
    return [
      band.label,
      n,
      ...candidateResults.map((result) => fmt(result.bandBias[index].bias, 1))
    ];
  });

  console.log(`Pilot completed games: ${games.length}; player-game observations: ${observations.length}; incomplete player observations: ${incomplete}`);
  console.log(`Holdout: ${split.calibration.length} calibration games / ${split.validation.length} validation games (${Math.round(split.validation.length / games.length * 100)}%); seed ${SEED}; split stratified by stored average-rating band.`);
  const calibrationPlayers = new Set(split.calibration.flatMap((row) => [row.white?.name, row.black?.name]).filter(Boolean));
  const validationPlayers = new Set(split.validation.flatMap((row) => [row.white?.name, row.black?.name]).filter(Boolean));
  const overlappingPlayers = [...validationPlayers].filter((name) => calibrationPlayers.has(name)).length;
  const overlappingValidationObservations = validationObservations.filter((row) => calibrationPlayers.has(row.playerName)).length;
  console.log(`Audit mismatches: review settings depth/verification ${auditResult.badDepth}/${games.length}; stored mean CPL ${auditResult.meanCplMismatch}; stored phase CPL ${auditResult.phaseCplMismatch}; matching null phase scores ${auditResult.matchingNullPhase}; no non-book moves ${auditResult.noBookMoveSamples}.`);
  console.log(`Player overlap across game split: ${overlappingPlayers} identities; ${overlappingValidationObservations}/${validationObservations.length} validation observations share a player identity with calibration.`);
  console.log('\nHeld-out overall comparison (predictions clipped to 800–2399 when outside the fitted range):');
  console.log(renderTable(['Candidate', 'N', 'MAE Elo', 'Mean bias', 'Within ±150', 'Clipped'], summaryRows));
  console.log('\nBias by actual Lichess rating band (prediction minus rating; + is overestimation):');
  console.log(renderTable(['Rating band', 'N', ...CANDIDATES.map((candidate) => `${candidate.label} bias`)], biasRows));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
