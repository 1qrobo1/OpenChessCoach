const fs = require('node:fs');
const path = require('node:path');
const { analyzeBatch, engineStatus, shutdown } = require('./engine');
const { isRapidTimeControl } = require('@openchesscoach/core');
const { reviewGame } = require('./review');
const { summarizePhaseCpl } = require('./rating-phase');

const PHASE_MODE = process.argv.includes('--phase');
const DATA_DIRECTORY = path.resolve(__dirname, '../../../packages/chess-core/data');
const LOOKUP_PATH = path.join(DATA_DIRECTORY, PHASE_MODE ? 'rating-pilot-rapid-300-phase-lookup.json' : 'rating-pilot-rapid-300-lookup.json');
const MEAN_LOOKUP_PATH = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-300-lookup.json');
const RESULTS_PATH = path.join(DATA_DIRECTORY, PHASE_MODE ? 'rating-pilot-rapid-300-phase-reference.json' : 'rating-pilot-rapid-300-reference.json');
const PROGRESS_PATH = path.join(DATA_DIRECTORY, PHASE_MODE ? 'rating-pilot-rapid-300-phase-reference-progress.json' : 'rating-pilot-rapid-300-reference-progress.json');
const ARCHIVE_URL = 'https://api.chess.com/pub/player/fixture-player-one/games/2026/09';
const REFERENCES = [
  {
    gameId: '184162913840',
    game: 'fixture-player-one vs Kalrav_OP',
    white: { name: 'fixture-player-one', actualRating: 1184, chessComEstimate: [1700, 1700] },
    black: { name: 'Kalrav_OP', actualRating: 1161, chessComEstimate: [1800, 1800] }
  },
  {
    gameId: '184269272974',
    game: 'nityam19 vs fixture-player-one',
    white: { name: 'nityam19', actualRating: 1145, chessComEstimate: [1600, 1700] },
    black: { name: 'fixture-player-one', actualRating: 1139, chessComEstimate: [1700, 1800] }
  }
];

function atomicWrite(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
}

function writeProgress(value) {
  fs.writeFileSync(PROGRESS_PATH, JSON.stringify({ updatedAt: new Date().toISOString(), ...value }));
}

function inverseCpl(averageCpl, knots) {
  const points = knots.map(({ ratingMidpoint, monotoneFitMeanCpl }) => ({ rating: ratingMidpoint, cpl: monotoneFitMeanCpl }));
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

async function main() {
  if (!engineStatus().binaryExists) throw new Error(`Stockfish unavailable: ${engineStatus().path}`);
  const lookup = JSON.parse(fs.readFileSync(LOOKUP_PATH, 'utf8'));
  const meanLookup = PHASE_MODE ? JSON.parse(fs.readFileSync(MEAN_LOOKUP_PATH, 'utf8')) : null;
  const response = await fetch(ARCHIVE_URL, { headers: { 'User-Agent': 'OpenChessCoach rating validation' } });
  if (!response.ok) throw new Error(`Chess.com archive request failed with ${response.status}`);
  const archive = await response.json();
  const gamesById = new Map((archive.games || []).map((game) => [String(game.url || '').split('/').pop(), game]));
  const output = [];

  for (let index = 0; index < REFERENCES.length; index += 1) {
    const reference = REFERENCES[index];
    const game = gamesById.get(reference.gameId);
    if (!game?.pgn) throw new Error(`Reference game ${reference.gameId} was not found in the Chess.com archive`);
    writeProgress({ phase: 'reviewing', completedGames: index, totalGames: REFERENCES.length, currentGame: reference.game, gameUrl: game.url });
    const review = await reviewGame(game.pgn, 14, analyzeBatch);
    if (!isRapidTimeControl(review.headers.TimeControl)) throw new Error(`Reference game ${reference.gameId} is not rapid by its PGN TimeControl header`);
    const perMoveCpl = review.records.map((record) => ({
      moveNumber: record.moveNumber,
      color: record.color,
      centipawnLoss: Number(record.classification.centipawnLoss || 0),
      isBook: record.classification.type === 'book'
    }));
    const phaseSummary = PHASE_MODE ? summarizePhaseCpl(perMoveCpl) : null;
    const sides = {};
    for (const color of ['white', 'black']) {
      const reviewedSide = color === 'white' ? 'w' : 'b';
      const wholeGameCpl = Number(review.summaries[reviewedSide].averageCentipawnLoss);
      const averageCpl = PHASE_MODE ? phaseSummary.players[reviewedSide].averageCpl : wholeGameCpl;
      sides[color] = {
        ...reference[color],
        averageCpl,
        ...(PHASE_MODE ? {
          wholeGameAverageCpl: wholeGameCpl,
          phaseAdjustedAverageCpl: averageCpl,
          phaseExcludedMoves: phaseSummary.players[reviewedSide].excludedMoves,
          meanBasedEstimatedRating: inverseCpl(wholeGameCpl, meanLookup.lookupKnots).estimatedRating
        } : {}),
        ...inverseCpl(averageCpl, lookup.lookupKnots)
      };
    }
    output.push({ game: reference.game, gameId: reference.gameId, timeControl: review.headers.TimeControl, ...(PHASE_MODE ? { lowTensionRanges: phaseSummary.ranges } : {}), white: sides.white, black: sides.black });
    writeProgress({ phase: 'reviewing', completedGames: index + 1, totalGames: REFERENCES.length, currentGame: null });
  }

  lookup.referenceValidation = output;
  lookup.generatedAt = new Date().toISOString();
  atomicWrite(LOOKUP_PATH, lookup);
  atomicWrite(RESULTS_PATH, { generatedAt: lookup.generatedAt, referenceValidation: output });
  writeProgress({ phase: 'complete', completedGames: output.length, totalGames: REFERENCES.length });
  console.log(JSON.stringify(output.map(({ game, white, black, lowTensionRanges }) => ({ game, lowTensionRanges, white: { name: white.name, wholeGameAverageCpl: white.wholeGameAverageCpl ?? white.averageCpl, phaseAdjustedAverageCpl: white.phaseAdjustedAverageCpl, meanBasedEstimatedRating: white.meanBasedEstimatedRating, estimatedRating: white.estimatedRating, bound: white.bound }, black: { name: black.name, wholeGameAverageCpl: black.wholeGameAverageCpl ?? black.averageCpl, phaseAdjustedAverageCpl: black.phaseAdjustedAverageCpl, meanBasedEstimatedRating: black.meanBasedEstimatedRating, estimatedRating: black.estimatedRating, bound: black.bound } })), null, 2));
}

main().then(() => shutdown()).catch((error) => {
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(PROGRESS_PATH, 'utf8')); } catch (_ignored) { /* No progress checkpoint exists yet. */ }
  writeProgress({ ...previous, phase: 'failed', error: error.message });
  shutdown();
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
