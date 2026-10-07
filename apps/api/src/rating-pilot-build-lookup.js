const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const DATA_DIRECTORY = path.resolve(__dirname, '../../../packages/chess-core/data');
const SAMPLE_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-sample.json');
const RESULTS_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-results.jsonl');
const LOOKUP_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-lookup.json');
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

function atomicWrite(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
}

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
    const fitted = Number(pool.value.toFixed(2));
    const output = [];
    for (let index = pool.start.index; index <= pool.end.index; index += 1) output.push(fitted);
    return output;
  });
}

async function main() {
  const sample = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8'));
  const allRows = [];
  const input = readline.createInterface({ input: fs.createReadStream(RESULTS_PATH), crlfDelay: Infinity });
  for await (const line of input) if (line.trim()) allRows.push(JSON.parse(line));
  const rows = allRows.filter((row) => row.status === 'completed');
  if (rows.length !== 302 || allRows.length !== 304) {
    throw new Error(`Unexpected pilot rows: ${rows.length} completed / ${allRows.length} total`);
  }
  const bandStats = BANDS.map((band, index) => {
    const games = rows.filter((row) => ['white', 'black'].some((color) => row[color].rating >= band.min && row[color].rating <= band.max));
    const players = rows.flatMap((row) => ['white', 'black'].map((color) => ({ ...row[color], gameId: row.gameId })))
      .filter((player) => player.rating >= band.min && player.rating <= band.max && Number.isFinite(player.averageCpl));
    const values = players.map((player) => player.averageCpl).sort((a, b) => a - b);
    const percentile = (p) => values.length ? Number(values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))].toFixed(2)) : null;
    return {
      ratingBand: band.label,
      ratingRange: [band.min, band.max],
      ratingMidpoint: (band.min + band.max) / 2,
      playerGameSamples: players.length,
      distinctGames: games.length,
      meanAverageCpl: values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : null,
      medianAverageCpl: values.length ? Number(((values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2).toFixed(2)) : null,
      p10: percentile(0.1), p25: percentile(0.25), p75: percentile(0.75), p90: percentile(0.9),
      min: values.length ? values[0] : null,
      max: values.length ? values[values.length - 1] : null,
      index
    };
  });
  const populated = bandStats.filter((band) => band.meanAverageCpl !== null);
  const fitted = poolAdjacentViolators(populated.map((band, index) => ({ ...band, index, meanCpl: band.meanAverageCpl, samples: band.playerGameSamples })));
  const lookupKnots = populated.map((band, index) => ({
    ratingBand: band.ratingBand,
    ratingMidpoint: band.ratingMidpoint,
    observedMeanCpl: band.meanAverageCpl,
    monotoneFitMeanCpl: fitted[index],
    playerGameSamples: band.playerGameSamples
  }));
  const completedPerBand = Object.fromEntries(BANDS.map(({ label }) => [label, rows.filter((row) => row.ratingBand === label).length]));
  const lookup = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: 'pilot',
    dataSource: sample.source,
    sample: { totalGames: sample.games.length, completedGames: rows.length, failedGames: allRows.length - rows.length, perBand: completedPerBand },
    review: { depth: 14, verificationDepth: 18, engine: 'Stockfish', metric: 'mean per-game player average CPL' },
    lookupMethod: {
      bucketBy: 'actual individual Lichess player rating',
      ratingBucketWidth: 200,
      rawStatistic: 'mean of per-game player average CPL',
      inverse: 'weighted pool-adjacent-violators fit constrained to non-increasing CPL as rating rises, then linear interpolation between rating-band midpoints',
      outsideRange: 'do not extrapolate; return below-800 or above-2399'
    },
    ratingBands: bandStats.map(({ index, ...band }) => band),
    lookupKnots,
    referenceValidation: [],
    limitations: ['Pilot calibration is rapid-only and based on a single monthly archive.', 'Lookup is built from 302 completed reviews; the 800-999 and 1400-1599 bands each have 37 of 38 selected games.']
  };
  atomicWrite(LOOKUP_PATH, lookup);
  console.log(JSON.stringify({ completedGames: rows.length, failedGames: allRows.length - rows.length, perBand: completedPerBand, lookupKnots: lookupKnots.length }));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
