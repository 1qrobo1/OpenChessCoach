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

function playerKey(row, side) {
  const name = String(row[side]?.name || '').trim().toLowerCase();
  return name || `unknown:${row.gameId}:${side}`;
}

function playerGroupedSplit(rows) {
  const parents = new Map();
  const find = (key) => {
    if (!parents.has(key)) parents.set(key, key);
    const parent = parents.get(key);
    if (parent !== key) parents.set(key, find(parent));
    return parents.get(key);
  };
  const union = (left, right) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parents.set(rightRoot, leftRoot);
  };
  for (const row of rows) union(playerKey(row, 'white'), playerKey(row, 'black'));

  const componentsByRoot = new Map();
  for (const row of rows) {
    const root = find(playerKey(row, 'white'));
    if (!componentsByRoot.has(root)) componentsByRoot.set(root, []);
    componentsByRoot.get(root).push(row);
  }
  const components = [...componentsByRoot.values()];
  const totals = Object.fromEntries(BANDS.map(({ label }) => [label, 0]));
  for (const component of components) for (const row of component) {
    if (!(row.ratingBand in totals)) throw new Error(`Unexpected pilot rating band: ${row.ratingBand}`);
    totals[row.ratingBand] += 1;
  }
  const targets = Object.fromEntries(BANDS.map(({ label }) => [label, totals[label] * 0.2]));
  const validationCounts = Object.fromEntries(BANDS.map(({ label }) => [label, 0]));
  const score = (counts) => BANDS.reduce((sum, { label }) => {
    const scale = Math.max(1, targets[label]);
    return sum + ((counts[label] - targets[label]) / scale) ** 2;
  }, 0);
  const random = mulberry32(SEED);
  const ordered = components.map((games) => ({ games, tie: random() }))
    .sort((left, right) => right.games.length - left.games.length || left.tie - right.tie);
  const selected = new Set();
  for (const component of ordered) {
    const counts = Object.fromEntries(BANDS.map(({ label }) => [label, validationCounts[label]]));
    const before = score(counts);
    for (const row of component.games) validationCounts[row.ratingBand] += 1;
    if (score(validationCounts) < before) selected.add(component.games[0].gameId);
    else for (const row of component.games) validationCounts[row.ratingBand] -= 1;
  }
  const validation = [];
  const calibration = [];
  for (const component of components) {
    if (selected.has(component[0].gameId)) validation.push(...component);
    else calibration.push(...component);
  }
  const calibrationPlayers = new Set(calibration.flatMap((row) => [playerKey(row, 'white'), playerKey(row, 'black')]));
  const validationPlayers = new Set(validation.flatMap((row) => [playerKey(row, 'white'), playerKey(row, 'black')]));
  const overlappingPlayers = [...calibrationPlayers].filter((player) => validationPlayers.has(player));
  if (overlappingPlayers.length) throw new Error(`Player-grouped split leaked ${overlappingPlayers.length} identities`);
  const splitCounts = Object.fromEntries(BANDS.map(({ label }) => [label, {
    calibration: totals[label] - validationCounts[label],
    validation: validationCounts[label],
    validationPercent: totals[label] ? Number((validationCounts[label] / totals[label] * 100).toFixed(1)) : 0
  }]));
  return {
    calibration,
    validation,
    splitCounts,
    componentCount: components.length,
    validationComponentCount: selected.size,
    largestComponentGames: Math.max(...components.map((component) => component.length)),
    overlapCount: overlappingPlayers.length
  };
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

function fitDirectPhaseIsotonic(observations) {
  const grouped = new Map();
  for (const observation of observations) {
    const phaseCpl = Number(observation.phaseCpl.toFixed(1));
    if (!grouped.has(phaseCpl)) grouped.set(phaseCpl, { sumRating: 0, samples: 0 });
    const group = grouped.get(phaseCpl);
    group.sumRating += observation.rating;
    group.samples += 1;
  }
  const points = [...grouped.entries()].sort(([left], [right]) => left - right).map(([phaseCpl, group]) => ({
    phaseCpl,
    samples: group.samples,
    value: group.sumRating / group.samples
  }));
  if (points.length < 2) throw new Error('Not enough distinct phase-CPL values to fit direct isotonic calibration');
  const fitted = fitMonotone(points, false);
  return points.map((point, index) => ({ phaseCpl: point.phaseCpl, rating: fitted[index] }));
}

function predictDirectPhaseIsotonic(phaseCpl, knots) {
  if (phaseCpl < knots[0].phaseCpl) return { rating: knots[0].rating, clipped: true };
  if (phaseCpl > knots[knots.length - 1].phaseCpl) return { rating: knots[knots.length - 1].rating, clipped: true };
  for (let index = 0; index < knots.length - 1; index += 1) {
    const left = knots[index];
    const right = knots[index + 1];
    if (phaseCpl < left.phaseCpl || phaseCpl > right.phaseCpl) continue;
    const fraction = (phaseCpl - left.phaseCpl) / (right.phaseCpl - left.phaseCpl);
    return { rating: left.rating + fraction * (right.rating - left.rating), clipped: false };
  }
  const exact = knots.find((point) => point.phaseCpl === phaseCpl);
  return { rating: exact?.rating ?? knots[0].rating, clipped: !exact };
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

function evaluate(validationObservations, predictObservation) {
  const results = validationObservations.map((observation) => {
    const estimate = predictObservation(observation);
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
  const split = playerGroupedSplit(games);
  const calibrationIds = new Set(split.calibration.map((row) => String(row.gameId)));
  const validationIds = new Set(split.validation.map((row) => String(row.gameId)));
  const calibrationObservations = observations.filter((row) => calibrationIds.has(row.gameId));
  const validationObservations = observations.filter((row) => validationIds.has(row.gameId));
  if (!calibrationObservations.length || !validationObservations.length) throw new Error('The deterministic split produced an empty player sample');

  const candidateResults = CANDIDATES.map((candidate) => {
    const knots = fitCandidate(calibrationObservations, candidate);
    return {
      candidate,
      ...evaluate(validationObservations, (observation) => predict(observation[candidate.id], knots, candidate.increasing))
    };
  });
  const directCandidate = { id: 'directPhaseIsotonic', label: 'Direct isotonic phase CPL' };
  const directModel = fitDirectPhaseIsotonic(calibrationObservations);
  candidateResults.push({
    candidate: directCandidate,
    ...evaluate(validationObservations, (observation) => predictDirectPhaseIsotonic(observation.phaseCpl, directModel))
  });

  const summaryRows = candidateResults.map(({ candidate, results, mae, bias, hitRate, clipped }) => [
    candidate.label,
    results.length,
    fmt(mae, 1),
    fmt(bias, 1),
    `${(hitRate * 100).toFixed(1)}%`,
    `${clipped} (${(clipped / results.length * 100).toFixed(1)}%)`
  ]);
  const biasRows = BANDS.map((band, index) => {
    const n = candidateResults[0].bandBias[index].n;
    return [band.label, n, ...candidateResults.map((result) => fmt(result.bandBias[index].bias, 1))];
  });
  const splitRows = BANDS.map(({ label }) => [
    label,
    split.splitCounts[label].calibration,
    split.splitCounts[label].validation,
    `${split.splitCounts[label].validationPercent}%`
  ]);
  const calibrationPlayers = new Set(split.calibration.flatMap((row) => [playerKey(row, 'white'), playerKey(row, 'black')]));
  const validationPlayers = new Set(split.validation.flatMap((row) => [playerKey(row, 'white'), playerKey(row, 'black')]));
  const overlapCount = [...calibrationPlayers].filter((player) => validationPlayers.has(player)).length;
  if (overlapCount || split.overlapCount) throw new Error(`Player leakage remains: ${Math.max(overlapCount, split.overlapCount)} identities`);

  console.log(`Pilot completed games: ${games.length}; complete player-game observations: ${observations.length}; incomplete observations: ${incomplete}.`);
  console.log(`Player-group split: ${split.calibration.length} calibration games / ${split.validation.length} validation games; ${split.componentCount} connected player/game components; ${split.validationComponentCount} in validation; largest component ${split.largestComponentGames} games; overlap 0; seed ${SEED}.`);
  console.log(`Audit: review depth/verification mismatches ${auditResult.badDepth}/${games.length}; stored mean CPL mismatches ${auditResult.meanCplMismatch}; stored phase CPL mismatches ${auditResult.phaseCplMismatch}; matching null phase scores ${auditResult.matchingNullPhase}; no non-book move samples ${auditResult.noBookMoveSamples}.`);
  console.log('\nGame-level stratification by average-rating band:');
  console.log(renderTable(['Average-rating band', 'Calibration games', 'Validation games', 'Validation share'], splitRows));
  console.log('\nHeld-out comparison (lookup predictions are clipped to 800–2399; direct isotonic CPL is clipped to calibration feature support):');
  console.log(renderTable(['Candidate', 'N', 'MAE Elo', 'Mean bias', 'Within ±150', 'Clipped (rate)'], summaryRows));
  console.log('\nBias by actual Lichess rating band (prediction minus rating; + is overestimation):');
  console.log(renderTable(['Rating band', 'N', ...candidateResults.map((result) => `${result.candidate.label} bias`)], biasRows));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
