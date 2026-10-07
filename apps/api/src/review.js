const { replayPgn, classifyMove, estimateGameRating, lichessGameAccuracy, performanceRatingFromResult, shouldRecheckMove } = require('@openchesscoach/core');
const { engineSettings } = require('./engine');
const { estimateGameLevel, hasRatingModel } = require('./rating-estimator');
const { runWorkQueue } = require('./work-queue');

async function reviewGame(pgn, depth = 14, analyze, { concurrency = 3, signal } = {}) {
  if (typeof analyze !== 'function') throw new TypeError('An analysis function is required');
  const game = replayPgn(pgn);
  if (!game.records.length) throw new Error('The PGN does not contain any playable moves.');
  const records = game.records.map((record) => ({ ...record }));
  const initialResults = [];

  // Memoize searches by position+depth+multiPv. A MultiPV-3 "before" search for
  // ply N+1 covers the single-line "after" search of ply N for the same depth,
  // since its rank-1 line carries identical score and best move.
  const searchCache = new Map();
  const cacheKey = (fen, searchDepth, multiPv) => `${fen}|${searchDepth}|${multiPv}`;
  const memoAnalyze = (fen, searchDepth, multiPv = 1) => {
    const key = cacheKey(fen, searchDepth, multiPv);
    if (searchCache.has(key)) return searchCache.get(key);
    const widerKey = multiPv === 1 ? cacheKey(fen, searchDepth, 3) : null;
    if (widerKey && searchCache.has(widerKey)) {
      const projected = searchCache.get(widerKey).then((result) => ({ ...result }));
      searchCache.set(key, projected);
      return projected;
    }
    const search = Promise.resolve().then(() => analyze(fen, searchDepth, undefined, signal, multiPv));
    searchCache.set(key, search);
    return search;
  };

  // Warm the MultiPV caches for every position first; per-ply classification
  // then reuses them, and each interior position is searched once total.
  await runWorkQueue(records, concurrency, (record) => memoAnalyze(record.prevFen, depth, 3));
  // The final position is nobody's prevFen — it needs its own single-line search.
  await memoAnalyze(records[records.length - 1].fen, depth, 1);

  await runWorkQueue(records.map((record, index) => ({ record, index })), concurrency, async ({ record, index }) => {
    const before = await memoAnalyze(record.prevFen, depth, 3);
    const after = await memoAnalyze(record.fen, depth, 1);
    const classification = classifyMove(record, index, records, before, after);
    initialResults[index] = { before, after, classification };
    records[index] = { ...record, engineBefore: before, engineAfter: after, classification };
  });

  const verificationResults = new Map();
  const verificationDepth = depth + 4;
  const recheckIndexes = records.map((_, index) => index).filter((index) =>
    shouldRecheckMove(initialResults[index].classification)
    || ['miss', 'mistake', 'blunder'].includes(initialResults[index - 1]?.classification.type));
  await runWorkQueue(recheckIndexes, concurrency, async (index) => {
    const record = records[index];
    const before = await memoAnalyze(record.prevFen, verificationDepth, 3);
    const after = await memoAnalyze(record.fen, verificationDepth, 1);
    verificationResults.set(index, { before, after });
  });

  const finalRecords = records.map((record) => ({ ...record }));
  let recheckedMoves = 0;
  let uncertainMoves = 0;
  for (let index = 0; index < finalRecords.length; index += 1) {
    const record = finalRecords[index];
    const verification = verificationResults.get(index);
    const before = verification?.before || initialResults[index].before;
    const after = verification?.after || initialResults[index].after;
    const classification = classifyMove(record, index, finalRecords, before, after);
    const initialType = initialResults[index].classification.type;
    const changed = classification.type !== initialType;
    if (verification) recheckedMoves += 1;
    if (changed) uncertainMoves += 1;
    finalRecords[index] = {
      ...record,
      engineBefore: before,
      engineAfter: after,
      classification,
      ...(verification || changed ? {
        verification: {
          status: changed ? 'uncertain' : 'confirmed',
          initialType,
          confirmedType: classification.type,
          initialLoss: initialResults[index].classification.loss,
          confirmedLoss: classification.loss,
          ...(verification ? { depth: verificationDepth } : { reason: 'classification changed after a preceding move was reclassified' })
        }
      } : {})
    };
  }

  const summaries = ['w', 'b'].reduce((result, color) => {
    const moves = finalRecords.filter((record) => record.color === color && record.classification.type !== 'book');
    const accuracy = lichessGameAccuracy(finalRecords, color);
    const oppositeColor = color === 'w' ? 'b' : 'w';
    const opponentAccuracy = lichessGameAccuracy(finalRecords, oppositeColor);
    const playerElo = game.headers[color === 'w' ? 'WhiteElo' : 'BlackElo'];
    const opponentElo = game.headers[color === 'w' ? 'BlackElo' : 'WhiteElo'];
    result[color] = {
      accuracy,
      gameRating: estimateGameRating(accuracy, opponentAccuracy, playerElo, opponentElo),
      performanceRating: performanceRatingFromResult(opponentElo, game.headers.Result, color),
      averageCentipawnLoss: Number(moves.length
        ? moves.reduce((sum, record) => sum + Number(record.classification.centipawnLoss || 0), 0) / moves.length
        : 0).toFixed(1),
      counts: moves.reduce((counts, record) => { counts[record.classification.type] = (counts[record.classification.type] || 0) + 1; return counts; }, {})
    };
    return result;
  }, {});

  const noRatingModel = { available: false, reason: 'No rating model is installed. Place ratingnet.onnx in your app-data folder or set RATING_MODEL_PATH.' };
  // estimateGameLevel returns null if the model file vanishes between the two
  // checks; fall back to the no-model shape so the payload contract stays stable.
  const estimatedGameLevel = hasRatingModel()
    ? (await estimateGameLevel(pgn)) ?? noRatingModel
    : noRatingModel;

  return {
    pgn,
    headers: game.headers,
    ...(estimatedGameLevel !== undefined ? { estimatedGameLevel } : {}),
    finalFen: game.finalFen,
    analysisSettings: {
      engine: initialResults.find((result) => result.before.engineName)?.before.engineName || 'Stockfish',
      depth,
      verificationDepth,
      classificationMultiPv: 3,
      ...engineSettings,
      recheckedMoves,
      uncertainMoves
    },
    records: finalRecords,
    summaries
  };
}

module.exports = { reviewGame };
