const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const DATA_DIRECTORY = path.join(__dirname, 'data');
const CANDIDATES = [
  'rating-pilot-rapid-2400-per-move-results.jsonl',
  'rating-pilot-rapid-2400-results.jsonl',
  'rating-pilot-rapid-2400-phase-results.jsonl',
  'rating-pilot-rapid-2400-per-move-phase-results.jsonl'
];
const BANDS = [
  [800, 999], [1000, 1199], [1200, 1399], [1400, 1599],
  [1600, 1799], [1800, 1999], [2000, 2199], [2200, 2399]
];

function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function loadLatestRows(file) {
  const latest = new Map();
  const input = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of input) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.gameId) latest.set(String(row.gameId), row);
  }
  return [...latest.values()].filter((row) => row.status === 'completed');
}

function averageRank(values) {
  const sorted = values.map((value, index) => ({ value, index })).sort((left, right) => left.value - right.value);
  const ranks = Array(values.length);
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && sorted[end].value === sorted[start].value) end += 1;
    const rank = ((start + 1) + end) / 2;
    for (let index = start; index < end; index += 1) ranks[sorted[index].index] = rank;
    start = end;
  }
  return ranks;
}

function pearson(x, y) {
  const meanX = x.reduce((sum, value) => sum + value, 0) / x.length;
  const meanY = y.reduce((sum, value) => sum + value, 0) / y.length;
  let covariance = 0;
  let sumSquaresX = 0;
  let sumSquaresY = 0;
  for (let index = 0; index < x.length; index += 1) {
    const dx = x[index] - meanX;
    const dy = y[index] - meanY;
    covariance += dx * dy;
    sumSquaresX += dx * dx;
    sumSquaresY += dy * dy;
  }
  return covariance / Math.sqrt(sumSquaresX * sumSquaresY);
}

function sampleStdDev(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
}

function linearFitMetrics(x, y, correlation) {
  const meanX = x.reduce((sum, value) => sum + value, 0) / x.length;
  const meanY = y.reduce((sum, value) => sum + value, 0) / y.length;
  let covariance = 0;
  let sumSquaresX = 0;
  for (let index = 0; index < x.length; index += 1) {
    covariance += (x[index] - meanX) * (y[index] - meanY);
    sumSquaresX += (x[index] - meanX) ** 2;
  }
  const slope = covariance / sumSquaresX;
  const intercept = meanY - slope * meanX;
  const mae = x.reduce((sum, value, index) => sum + Math.abs(intercept + slope * value - y[index]), 0) / x.length;
  const ratingSd = sampleStdDev(y);
  const gaussianLinearMae = ratingSd * Math.sqrt(Math.max(0, 1 - correlation ** 2)) * Math.sqrt(2 / Math.PI);
  const targetResidualSd = 150 / Math.sqrt(2 / Math.PI);
  const correlationFor150 = Math.sqrt(Math.max(0, 1 - (targetResidualSd / ratingSd) ** 2));
  return { slope, intercept, inSampleMae: mae, gaussianLinearMae, correlationFor150, ratingSd };
}

async function main() {
  const input = CANDIDATES.map((name) => path.join(DATA_DIRECTORY, name)).find((file) => fs.existsSync(file));
  if (!input) throw new Error(`No per-move pilot result file found; checked ${CANDIDATES.join(', ')}`);
  const rows = await loadLatestRows(input);
  const phaseCpl = [];
  const rating = [];
  let omitted = 0;
  for (const row of rows) {
    for (const side of ['white', 'black']) {
      const x = numeric(row[side]?.phaseAdjustedAverageCpl);
      const y = numeric(row[side]?.rating);
      if (x === null || y === null || !BANDS.some(([minimum, maximum]) => y >= minimum && y <= maximum)) {
        omitted += 1;
        continue;
      }
      phaseCpl.push(x);
      rating.push(y);
    }
  }
  if (phaseCpl.length < 2) throw new Error('Not enough complete phase-CPL/rating observations');

  const rPearson = pearson(phaseCpl, rating);
  const rSpearman = pearson(averageRank(phaseCpl), averageRank(rating));
  const linear = linearFitMetrics(phaseCpl, rating, rPearson);
  console.log(`Complete pilot games: ${rows.length}; complete player-game pairs: ${phaseCpl.length}; omitted pairs: ${omitted}.`);
  console.log(`Phase-weighted CPL vs Lichess rating: Pearson r=${rPearson.toFixed(4)}; Spearman rho=${rSpearman.toFixed(4)}; R²=${(rPearson ** 2).toFixed(4)}.`);
  console.log(`Rating SD=${linear.ratingSd.toFixed(1)} Elo; full-sample linear-fit MAE=${linear.inSampleMae.toFixed(1)} Elo (optimistic in-sample); Gaussian-linear residual MAE benchmark=${linear.gaussianLinearMae.toFixed(1)} Elo.`);
  console.log(`Under a bivariate-Gaussian linear benchmark, |r|≈${linear.correlationFor150.toFixed(3)} would be needed for 150 Elo MAE; this is a heuristic, not a lower bound for arbitrary nonlinear mappings.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
