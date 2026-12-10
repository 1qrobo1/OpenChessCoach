const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { analyzeBatch, engineStatus, shutdown } = require('./engine');
const { isRapidTimeControl } = require('@openchesscoach/core');
const { reviewGame } = require('./review');
const { LOW_TENSION_RULE, summarizePhaseCpl } = require('./rating-phase');
const { runWorkQueue } = require('./work-queue');

const ARCHIVE_NAME = 'lichess_db_standard_rated_2026-08.pgn.zst';
const ARCHIVE_BYTES = 30145862359;
const ARCHIVE_SHA256 = '6bf6fa8a5dee7bb81d1874ac312160060daf12f18a29dc2740a3bf6f5e5e6248';
const FULL_PILOT_RUN = process.argv.includes('--full-2400');
const PER_MOVE_RUN = process.argv.includes('--per-move');
const TARGET_PER_BAND = FULL_PILOT_RUN ? 300 : 38;
const FULL_PILOT_REVIEW_CONCURRENCY = 10;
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
const REVIEW_DEPTH = 14;
const VERIFICATION_DEPTH = 18;
const ZSTD_SKIPPABLE_MAGIC_SUFFIX = Buffer.from([0x2a, 0x4d, 0x18]);
const DATA_DIRECTORY = path.resolve(__dirname, '../../../packages/chess-core/data');
const ARCHIVE_PATH = path.join(process.env.TEMP || process.env.TMP || '', ARCHIVE_NAME);
const RUN_STEM = `rating-pilot-rapid-${FULL_PILOT_RUN ? '2400' : '300'}`;
const SAMPLE_PATH = path.join(DATA_DIRECTORY, `${RUN_STEM}-sample.json`);
const RESULTS_PATH = path.join(DATA_DIRECTORY, `${RUN_STEM}${PER_MOVE_RUN ? '-per-move' : ''}-results.jsonl`);
const LOOKUP_PATH = path.join(DATA_DIRECTORY, PER_MOVE_RUN ? `${RUN_STEM}-phase-lookup.json` : `${RUN_STEM}-lookup.json`);
const PROGRESS_PATH = path.join(DATA_DIRECTORY, `${RUN_STEM}${PER_MOVE_RUN ? '-per-move' : ''}-progress.json`);

function atomicWrite(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  fs.renameSync(temporary, file);
}

function progress(fields) {
  fs.writeFileSync(PROGRESS_PATH, JSON.stringify({ updatedAt: new Date().toISOString(), runMode: PER_MOVE_RUN ? 'per-move-phase' : 'mean', ...fields }));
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

function bandFor(rating) {
  return BANDS.find((band) => rating >= band.min && rating <= band.max);
}

class RemoveZstdSkippableFrames extends Transform {
  constructor() {
    super();
    this.pending = Buffer.alloc(0);
  }

  _transform(chunk, _encoding, callback) {
    const data = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    let cursor = 0;
    let searchFrom = 0;
    let incompleteMarker = -1;
    while (searchFrom <= data.length - 3) {
      const index = data.indexOf(ZSTD_SKIPPABLE_MAGIC_SUFFIX, searchFrom);
      if (index < 0) break;
      if (data[index - 1] < 0x50 || data[index - 1] > 0x5f) {
        searchFrom = index + 1;
        continue;
      }
      if (index < 1 || index + 7 > data.length) {
        incompleteMarker = Math.max(0, index - 1);
        break;
      }
      const payloadLength = data.readUInt32LE(index + 3);
      if (payloadLength !== 4) {
        searchFrom = index + 1;
        continue;
      }
      const end = index - 1 + 8 + payloadLength;
      if (end + 4 > data.length) {
        incompleteMarker = index - 1;
        break;
      }
      if (data.readUInt32LE(end) !== 0xfd2fb528) {
        searchFrom = index + 1;
        continue;
      }
      this.push(data.subarray(cursor, index - 1));
      cursor = end;
      searchFrom = end;
    }
    const safeEnd = incompleteMarker >= 0 ? incompleteMarker : Math.max(cursor, data.length - 11);
    if (safeEnd > cursor) this.push(data.subarray(cursor, safeEnd));
    this.pending = data.subarray(safeEnd);
    callback();
  }

  _flush(callback) {
    if (this.pending.length) this.push(this.pending);
    callback();
  }
}

function parseTag(line) {
  const match = line.match(/^\[([A-Za-z][A-Za-z0-9]*)\s+"((?:\\.|[^"])*)"\]\s*$/);
  if (!match) return null;
  return [match[1], match[2].replace(/\\([\\"])/g, '$1')];
}

function gameMetadata(lines, index) {
  const headers = {};
  for (const line of lines) {
    if (!line.startsWith('[')) break;
    const tag = parseTag(line);
    if (tag) headers[tag[0]] = tag[1];
  }
  const whiteRating = Number(headers.WhiteElo);
  const blackRating = Number(headers.BlackElo);
  const averageRating = (whiteRating + blackRating) / 2;
  const band = bandFor(averageRating);
  if (!band || !Number.isFinite(whiteRating) || !Number.isFinite(blackRating) || !isRapidTimeControl(headers.TimeControl)) return null;
  const siteId = headers.Site?.match(/lichess\.org\/([A-Za-z0-9]{6,16})/i)?.[1];
  return {
    gameId: siteId || `${headers.Date || 'undated'}-${index}`,
    ratingBand: band.label,
    averageRating,
    white: { name: headers.White || 'White', rating: whiteRating },
    black: { name: headers.Black || 'Black', rating: blackRating },
    result: headers.Result || '*',
    date: headers.Date || null,
    timeControl: headers.TimeControl,
    headers,
    pgn: lines.join('\n')
  };
}

async function verifyArchive() {
  const stat = fs.statSync(ARCHIVE_PATH);
  if (stat.size !== ARCHIVE_BYTES) throw new Error(`Archive size mismatch: ${stat.size}`);
  progress({ phase: 'checksum', archive: ARCHIVE_NAME, bytesRead: 0, totalBytes: stat.size });
  const hash = crypto.createHash('sha256');
  let bytesRead = 0;
  let nextCheckpoint = 1024 ** 3;
  for await (const chunk of fs.createReadStream(ARCHIVE_PATH, { highWaterMark: 16 * 1024 * 1024 })) {
    hash.update(chunk);
    bytesRead += chunk.length;
    if (bytesRead >= nextCheckpoint) {
      progress({ phase: 'checksum', archive: ARCHIVE_NAME, bytesRead, totalBytes: stat.size });
      nextCheckpoint += 1024 ** 3;
    }
  }
  const actual = hash.digest('hex');
  if (actual !== ARCHIVE_SHA256) throw new Error(`Archive SHA-256 mismatch: ${actual}`);
  progress({ phase: 'checksum-verified', archive: ARCHIVE_NAME, bytesRead, sha256: actual });
}

async function sampleArchive() {
  const reservoirs = Object.fromEntries(BANDS.map((band) => [band.label, []]));
  const candidateCounts = Object.fromEntries(BANDS.map((band) => [band.label, 0]));
  const random = mulberry32(20260924);
  let scannedGames = 0;
  let rapidGames = 0;
  let currentLines = [];
  let nextCheckpoint = 250000;

  const consider = () => {
    if (!currentLines.length) return;
    scannedGames += 1;
    const game = gameMetadata(currentLines, scannedGames);
    currentLines = [];
    if (game) {
      rapidGames += 1;
      const band = game.ratingBand;
      const seen = ++candidateCounts[band];
      const reservoir = reservoirs[band];
      if (reservoir.length < TARGET_PER_BAND) reservoir.push(game);
      else {
        const replacement = Math.floor(random() * seen);
        if (replacement < TARGET_PER_BAND) reservoir[replacement] = game;
      }
    }
    if (scannedGames >= nextCheckpoint) {
      progress({
        phase: 'sampling', scannedGames, rapidGames,
        candidateCounts: { ...candidateCounts },
        reservoirCounts: Object.fromEntries(BANDS.map(({ label }) => [label, reservoirs[label].length]))
      });
      nextCheckpoint += 250000;
    }
  };

  progress({ phase: 'sampling', scannedGames: 0, rapidGames: 0, candidateCounts, reservoirCounts: Object.fromEntries(BANDS.map(({ label }) => [label, 0])) });
  const compressed = fs.createReadStream(ARCHIVE_PATH, { highWaterMark: 4 * 1024 * 1024 });
  const decoded = zlib.createZstdDecompress();
  const decompression = pipeline(compressed, new RemoveZstdSkippableFrames(), decoded);
  const lines = readline.createInterface({ input: decoded, crlfDelay: Infinity });
  for await (const line of lines) {
    if (/^\[Event\s/.test(line) && currentLines.length) consider();
    currentLines.push(line);
  }
  await decompression;
  consider();

  const missing = BANDS.filter(({ label }) => reservoirs[label].length < TARGET_PER_BAND);
  if (missing.length) throw new Error(`Insufficient rapid archive games in bands: ${missing.map((band) => band.label).join(', ')}`);
  const games = BANDS.flatMap(({ label }) => reservoirs[label]);
  const sample = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: { name: 'Lichess rated standard games', archive: ARCHIVE_NAME, archiveBytes: ARCHIVE_BYTES, archiveSha256: ARCHIVE_SHA256 },
    method: {
      sampleStrategy: 'reservoir sample by average player rating after rapid TimeControl filtering',
      timeControl: 'Lichess rapid estimated duration: base + 40 × increment, 480–1499 seconds',
      targetGamesPerBand: TARGET_PER_BAND,
      bands: BANDS.map(({ label }) => label),
      seed: 20260924,
      reviewDepth: REVIEW_DEPTH,
      verificationDepth: VERIFICATION_DEPTH,
      metric: PER_MOVE_RUN
        ? 'per-move CPL retained; calibration uses the phase-adjusted average excluding merged low-tension ranges'
        : 'average centipawn loss per player, excluding book moves as in the existing review pipeline'
    },
    scan: { scannedGames, rapidGames, candidateCounts },
    games
  };
  atomicWrite(SAMPLE_PATH, sample);
  progress({ phase: 'sampled', scannedGames, rapidGames, selectedGames: games.length, candidateCounts, selectedPerBand: Object.fromEntries(BANDS.map(({ label }) => [label, reservoirs[label].length])) });
  return sample;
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

function buildLookup(rows, sample) {
  const bandStats = BANDS.map((band, index) => {
    const players = rows.flatMap((row) => ['white', 'black'].map((color) => row[color]))
      .filter((player) => player.rating >= band.min && player.rating <= band.max && Number.isFinite(player.averageCpl));
    const values = players.map((player) => player.averageCpl).sort((a, b) => a - b);
    const percentile = (p) => values.length ? Number(values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))].toFixed(2)) : null;
    return {
      ratingBand: band.label,
      ratingRange: [band.min, band.max],
      ratingMidpoint: (band.min + band.max) / 2,
      playerGameSamples: players.length,
      distinctGames: new Set(players.map((player) => player.gameId)).size,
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
  const lookup = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: 'pilot',
    dataSource: sample.source,
    sample: { totalGames: rows.length, completedGames: rows.length, failedGames: 0, perBand: sample.scan.candidateCounts },
    review: { depth: REVIEW_DEPTH, verificationDepth: VERIFICATION_DEPTH, engine: 'Stockfish', metric: 'mean per-game player average CPL' },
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
    limitations: ['Pilot calibration is rapid-only and based on a single monthly archive.']
  };
  atomicWrite(LOOKUP_PATH, lookup);
  return lookup;
}

function buildPhaseLookup(rows, sample, failedGames) {
  const bandStats = BANDS.map((band, index) => {
    const games = rows.filter((row) => ['white', 'black'].some((color) => row[color].rating >= band.min && row[color].rating <= band.max));
    const players = rows.flatMap((row) => ['white', 'black'].map((color) => row[color]))
      .filter((player) => player.rating >= band.min && player.rating <= band.max && Number.isFinite(player.phaseAdjustedAverageCpl));
    const values = players.map((player) => player.phaseAdjustedAverageCpl).sort((a, b) => a - b);
    const percentile = (p) => values.length ? Number(values[Math.min(values.length - 1, Math.floor((values.length - 1) * p))].toFixed(2)) : null;
    return {
      ratingBand: band.label,
      ratingRange: [band.min, band.max],
      ratingMidpoint: (band.min + band.max) / 2,
      playerGameSamples: players.length,
      distinctGames: games.length,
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
  const completedPerBand = Object.fromEntries(BANDS.map(({ label }) => [label, rows.filter((row) => row.ratingBand === label).length]));
  const lookup = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: 'pilot-phase-weighted',
    dataSource: sample.source,
    sample: { totalGames: sample.games.length, completedGames: rows.length, failedGames, perBand: completedPerBand },
    review: { depth: REVIEW_DEPTH, verificationDepth: VERIFICATION_DEPTH, engine: 'Stockfish', metric: 'mean per-game phase-adjusted player CPL' },
    lookupMethod: {
      bucketBy: 'actual individual Lichess player rating',
      ratingBucketWidth: 200,
      rawStatistic: 'mean of per-game player CPL after excluding merged low-tension move ranges',
      phaseRule: LOW_TENSION_RULE,
      inverse: 'weighted pool-adjacent-violators fit constrained to non-increasing CPL as rating rises, then linear interpolation between rating-band midpoints',
      outsideRange: 'do not extrapolate; return below-800 or above-2399'
    },
    ratingBands: bandStats.map(({ index, ...band }) => band),
    lookupKnots,
    referenceValidation: [],
    limitations: ['Pilot calibration is rapid-only and based on a single monthly archive.', 'The phase rule is a CPL-based proxy for low tension and has been validated against two reference games.']
  };
  atomicWrite(LOOKUP_PATH, lookup);
  return lookup;
}

function resultRow(game, review) {
  const perMoveCpl = review.records.map((record) => ({
    ply: record.ply,
    moveNumber: record.moveNumber,
    color: record.color,
    centipawnLoss: Number(record.classification.centipawnLoss || 0),
    isBook: record.classification.type === 'book'
  }));
  const row = {
    status: 'completed', gameId: game.gameId, ratingBand: game.ratingBand, date: game.date,
    timeControl: game.timeControl, result: game.result,
    white: { name: game.white.name, rating: game.white.rating, averageCpl: Number(review.summaries.w.averageCentipawnLoss) },
    black: { name: game.black.name, rating: game.black.rating, averageCpl: Number(review.summaries.b.averageCentipawnLoss) },
    depth: REVIEW_DEPTH, verificationDepth: VERIFICATION_DEPTH,
    recheckedMoves: review.analysisSettings.recheckedMoves,
    uncertainMoves: review.analysisSettings.uncertainMoves
  };
  if (PER_MOVE_RUN) {
    const phaseSummary = summarizePhaseCpl(perMoveCpl);
    row.white.phaseAdjustedAverageCpl = phaseSummary.players.w.averageCpl;
    row.white.phaseRetainedMoves = phaseSummary.players.w.retainedMoves;
    row.white.phaseExcludedMoves = phaseSummary.players.w.excludedMoves;
    row.black.phaseAdjustedAverageCpl = phaseSummary.players.b.averageCpl;
    row.black.phaseRetainedMoves = phaseSummary.players.b.retainedMoves;
    row.black.phaseExcludedMoves = phaseSummary.players.b.excludedMoves;
    row.lowTensionRanges = phaseSummary.ranges;
    row.lowTensionWindowCount = phaseSummary.qualifyingWindowCount;
    row.perMoveCpl = perMoveCpl;
  }
  return row;
}

function latestRows(rows) {
  const latest = new Map();
  for (const row of rows) latest.set(row.gameId, row);
  return [...latest.values()];
}

async function loadRows() {
  if (!fs.existsSync(RESULTS_PATH)) return [];
  const rows = [];
  const input = readline.createInterface({ input: fs.createReadStream(RESULTS_PATH), crlfDelay: Infinity });
  for await (const line of input) if (line.trim()) rows.push(JSON.parse(line));
  return rows;
}

async function main() {
  fs.mkdirSync(DATA_DIRECTORY, { recursive: true });
  if (!fs.existsSync(ARCHIVE_PATH)) throw new Error(`Cached archive not found: ${ARCHIVE_PATH}`);
  if (!engineStatus().binaryExists) throw new Error(`Stockfish unavailable: ${engineStatus().path}`);
  await verifyArchive();

  const sample = fs.existsSync(SAMPLE_PATH)
    ? JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8'))
    : await sampleArchive();
  const rows = await loadRows();
  const latest = latestRows(rows);
  const completedIds = new Set(latest.filter((row) => row.status === 'completed').map((row) => row.gameId));
  const games = sample.games.filter((game) => !completedIds.has(game.gameId));
  const currentCounts = () => {
    const current = latestRows(rows);
    return {
      completedGames: current.filter((row) => row.status === 'completed').length,
      failedGames: current.filter((row) => row.status === 'failed').length,
      perBandCompleted: current.filter((row) => row.status === 'completed').reduce((counts, row) => (counts[row.ratingBand] = (counts[row.ratingBand] || 0) + 1, counts), {})
    };
  };
  const reviewConcurrency = FULL_PILOT_RUN ? Math.min(FULL_PILOT_REVIEW_CONCURRENCY, engineStatus().maxWorkers) : 1;
  let activeGames = [];
  const reportReviewProgress = (phase = 'reviewing', extra = {}) => progress({
    phase,
    selectedGames: sample.games.length,
    ...currentCounts(),
    currentGameId: activeGames.length === 1 ? activeGames[0].game.gameId : null,
    activeGames: activeGames.map(({ game, gameInQueue }) => ({ gameId: game.gameId, ratingBand: game.ratingBand, gameInQueue })),
    reviewConcurrency,
    ...extra
  });
  reportReviewProgress();

  const processGame = async (game, index) => {
    const gameInQueue = index + 1;
    activeGames.push({ game, gameInQueue });
    reportReviewProgress();
    const maxAttempts = PER_MOVE_RUN ? 2 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const review = await reviewGame(game.pgn, REVIEW_DEPTH, analyzeBatch);
        const row = resultRow(game, review);
        fs.appendFileSync(RESULTS_PATH, `${JSON.stringify(row)}\n`);
        rows.push(row);
        activeGames = activeGames.filter((active) => active.game.gameId !== game.gameId);
        reportReviewProgress('reviewing', { gameInQueue });
        return;
      } catch (error) {
        const failedRow = { status: 'failed', gameId: game.gameId, ratingBand: game.ratingBand, error: error.message, attempt };
        fs.appendFileSync(RESULTS_PATH, `${JSON.stringify(failedRow)}\n`);
        rows.push(failedRow);
        const retryable = /Engine (?:timeout|exited|initialization timeout)/i.test(error.message);
        const retrying = attempt < maxAttempts && retryable;
        if (retrying) {
          reportReviewProgress('retrying', { currentGameId: game.gameId, currentRatingBand: game.ratingBand, gameInQueue, attempt, error: error.message });
          await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        activeGames = activeGames.filter((active) => active.game.gameId !== game.gameId);
        reportReviewProgress('reviewing', { currentRatingBand: game.ratingBand, gameInQueue, attempt, error: error.message });
        return;
      }
    }
  };

  try {
    await runWorkQueue(games, reviewConcurrency, processGame);
  } finally {
    shutdown();
  }

  const finalRows = latestRows(rows);
  const successfulRows = finalRows.filter((row) => row.status === 'completed');
  const failedGames = finalRows.filter((row) => row.status === 'failed').length;
  if (successfulRows.length !== sample.games.length) throw new Error(`Pilot incomplete: ${successfulRows.length}/${sample.games.length} reviews completed (${failedGames} unresolved failures)`);
  const lookup = PER_MOVE_RUN
    ? buildPhaseLookup(successfulRows, sample, failedGames)
    : buildLookup(successfulRows, sample);
  progress({ phase: 'complete', selectedGames: sample.games.length, completedGames: successfulRows.length, failedGames, lookupKnots: lookup.lookupKnots.length });
  console.log(JSON.stringify({ phase: 'complete', runMode: PER_MOVE_RUN ? 'per-move-phase' : 'mean', selectedGames: sample.games.length, completedGames: successfulRows.length, lookupKnots: lookup.lookupKnots.length }));
}

main().catch((error) => {
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(PROGRESS_PATH, 'utf8')); } catch (_ignored) { /* No progress checkpoint exists yet. */ }
  progress({ ...previous, phase: 'failed', error: error.message });
  shutdown();
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
