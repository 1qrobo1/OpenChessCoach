const { Chess } = require('chess.js');
const { replayPgn, classifyMove, classifyGameHybrid, applySyzygyOverridesToRecords, estimateGameRating, chesscomEstimateGameRating, lichessGameAccuracy, chesscomGameAccuracy, parsePlayerElo, performanceRatingFromResult, shouldRecheckMove, CLASSIFICATION_THRESHOLDS } = require('@openchesscoach/core');
const { engineSettings } = require('./engine');
const { estimateGameLevel, hasRatingModel } = require('./rating-estimator');
const { runWorkQueue } = require('./work-queue');
const { analyzeRecordTacticalThreat } = require('./tactical-analyzer');

function terminalPositionEvaluation(fen, searchDepth) {
  try {
    const board = new Chess(fen);
    if (!board.isGameOver()) return null;
    if (board.isCheckmate()) {
      // Side to move is checkmated: White to move -> -10000, Black to move -> +10000.
      const rawCp = board.turn() === 'w' ? -10000 : 10000;
      return {
        rawCp,
        score: '#M0',
        bestMoveUci: '(none)',
        bestMove: '(none)',
        alternatives: [],
        depth: searchDepth,
        engineName: 'Terminal'
      };
    }
    return {
      rawCp: 0,
      score: '0.00',
      bestMoveUci: '(none)',
      bestMove: '(none)',
      alternatives: [],
      depth: searchDepth,
      engineName: 'Terminal'
    };
  } catch (_error) {
    return null;
  }
}

function applyBrilliantCap(records, maxPerGame = CLASSIFICATION_THRESHOLDS.brilliant.maxPerGame) {
  let brilliantCount = 0;
  for (const record of records) {
    if (record.classification?.type !== 'brilliant') continue;
    brilliantCount += 1;
    if (brilliantCount <= maxPerGame) continue;
    const fallbackType = record.classification.baseType || 'best';
    record.classification = {
      ...record.classification,
      type: fallbackType,
      brilliantLimit: 'Per-game Brilliant cap of ' + maxPerGame
        + '; earlier Brilliant moves were kept'
    };
    if (record.verification) {
      record.verification = { ...record.verification, confirmedType: fallbackType };
    }
  }
  return records;
}

async function reviewGame(
  pgn,
  depth = 14,
  analyze,
  {
    concurrency = 3,
    signal,
    classifierProfile,
    fastMode = false,
    multiPv = fastMode ? 1 : 3,
    useHybridMl = false,
    enableSyzygy = true,
    syzygyOptions = null
  } = {}
) {
  if (typeof analyze !== 'function') throw new TypeError('An analysis function is required');
  const isFast = Boolean(fastMode) || Number(multiPv) === 1;
  const searchMultiPv = isFast ? 1 : 3;
  const isHybridProfile = classifierProfile === 'chesscom-hybrid' || Boolean(useHybridMl) || isFast;
  // "none" keeps the default centipawn classifier; a named profile is opt-in.
  const profile = classifierProfile === 'chesscom-hybrid'
    ? 'chesscom'
    : (classifierProfile && classifierProfile !== 'none' ? classifierProfile : undefined);
  const game = replayPgn(pgn);
  if (!game.records.length) throw new Error('The PGN does not contain any playable moves.');
  const whiteElo = parsePlayerElo(game.headers?.WhiteElo);
  const blackElo = parsePlayerElo(game.headers?.BlackElo);
  const records = game.records.map((record) => {
    const elo = record.color === 'w' ? whiteElo : blackElo;
    return elo !== null ? { ...record, playerElo: elo } : { ...record };
  });
  const initialResults = [];

  // Memoize searches by position+depth+multiPv. A MultiPV-3 "before" search for
  // ply N+1 covers the single-line "after" search of ply N for the same depth,
  // since its rank-1 line carries identical score and best move.
  const searchCache = new Map();
  const cacheKey = (fen, searchDepth, multiPv) => `${fen}|${searchDepth}|${multiPv}`;
  const memoAnalyze = (fen, searchDepth, multiPv = 1) => {
    const key = cacheKey(fen, searchDepth, multiPv);
    if (searchCache.has(key)) return searchCache.get(key);
    const terminal = terminalPositionEvaluation(fen, searchDepth);
    if (terminal) {
      const resolved = Promise.resolve(terminal);
      searchCache.set(key, resolved);
      return resolved;
    }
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

  const verificationResults = new Map();
  const verificationDepth = isFast ? depth : depth + 4;
  let finalRecords;
  let recheckedMoves = 0;
  let uncertainMoves = 0;
  let engineName = 'Stockfish';

  try {
    // Warm the caches for every position first; per-ply classification
    // then reuses them, and each interior position is searched once total.
    await runWorkQueue(records, concurrency, (record) => memoAnalyze(record.prevFen, depth, searchMultiPv));
    // The final position is nobody's prevFen — it needs its own single-line search.
    await memoAnalyze(records[records.length - 1].fen, depth, 1);

    // Sequential because Miss reads the opponent's previous label; every engine
    // search above is already warmed, so this pass adds no search latency.
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const before = await memoAnalyze(record.prevFen, depth, searchMultiPv);
      const after = await memoAnalyze(record.fen, depth, 1);
      const classification = classifyMove(record, index, records, before, after, profile);
      initialResults[index] = { before, after, classification };
      records[index] = { ...record, engineBefore: before, engineAfter: after, classification };
    }

    const recheckIndexes = isFast ? [] : records.map((_, index) => index).filter((index) => {
      const cls = initialResults[index].classification;
      const isSharpTactical = cls?.sharpness?.level === 'razor' && ['inaccuracy', 'mistake', 'best'].includes(cls.type);
      return shouldRecheckMove(cls)
        || isSharpTactical
        || ['miss', 'mistake', 'blunder'].includes(initialResults[index - 1]?.classification.type);
    });
    await runWorkQueue(recheckIndexes, concurrency, async (index) => {
      const record = records[index];
      const before = await memoAnalyze(record.prevFen, verificationDepth, searchMultiPv);
      const after = await memoAnalyze(record.fen, verificationDepth, 1);
      verificationResults.set(index, { before, after });
    });

    finalRecords = records.map((record) => ({ ...record }));
    for (let index = 0; index < finalRecords.length; index += 1) {
      const record = finalRecords[index];
      const verification = verificationResults.get(index);
      const before = verification?.before || initialResults[index].before;
      const after = verification?.after || initialResults[index].after;
      let classification = classifyMove(record, index, finalRecords, before, after, profile);
      const initialClassification = initialResults[index].classification;
      const initialType = initialClassification.type;
      // Brilliant is extraordinary enough that it must survive an independent
      // search at depth+4. If only one depth claims it, fall back to the other
      // depth's non-Brilliant label instead of letting the badge flicker.
      if (initialType === 'brilliant' || classification.type === 'brilliant') {
        if (initialType !== 'brilliant' || classification.type !== 'brilliant') {
          const fallbackType = initialType !== 'brilliant'
            ? initialType
            : classification.type !== 'brilliant'
              ? classification.type
              : classification.baseType || 'best';
          classification = {
            ...classification,
            type: fallbackType,
            brilliantStability: 'Brilliant requires the same verdict at both search depths'
          };
        }
      }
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

    engineName = initialResults.find((result) => result?.before?.engineName)?.before.engineName || 'Stockfish';
  } finally {
    searchCache.clear();
    verificationResults.clear();
    initialResults.length = 0;
  }

  // Optional Hybrid ML refinement: Tri-Blend (MultiPV=3) or #17b Fast-Mode (1-PV)
  let hybridMode = null;
  if (isHybridProfile && (profile === 'chesscom' || isFast)) {
    const hybridClasses = classifyGameHybrid(finalRecords, {
      whiteElo: whiteElo ?? 1200,
      blackElo: blackElo ?? 1200,
      pgn,
      fastMode: isFast
    });
    for (let i = 0; i < finalRecords.length; i += 1) {
      if (hybridClasses[i]) {
        finalRecords[i] = { ...finalRecords[i], classification: hybridClasses[i] };
      }
    }
    hybridMode = hybridClasses[0]?.hybridMode || (isFast ? 'fast-1pv-seq17b' : 'triblend-phase-split');
  }

  // Brilliant is deliberately scarce. Keep the earliest candidates and fall
  // back to their base label once the per-game budget is exhausted; this also
  // keeps the badge from becoming a synonym for "many good moves" in one game.
  applyBrilliantCap(finalRecords);

  // Remote 7-piece Syzygy WDL override with in-memory FEN cache & graceful offline fallback
  let syzygyStats = { enabled: Boolean(enableSyzygy), status: 'idle', eligible: 0, probed: 0, overridden: 0, offlineFallback: false };
  if (enableSyzygy) {
    const res = await applySyzygyOverridesToRecords(finalRecords, {
      signal,
      ...(syzygyOptions && typeof syzygyOptions === 'object' ? syzygyOptions : {})
    });
    const status = res.offlineFallback ? 'offline' : (res.eligible > 0 ? 'verified' : 'idle');
    syzygyStats = { enabled: true, status, ...res };
  }

  for (let i = 0; i < finalRecords.length; i += 1) {
    const threat = analyzeRecordTacticalThreat(finalRecords[i]);
    if (threat) {
      finalRecords[i] = { ...finalRecords[i], tacticalThreat: threat };
    }
  }

  const tcRaw = String(game.headers?.TimeControl || '').trim();
  let timeClass = 'rapid';
  if (tcRaw.includes('/')) {
    timeClass = 'daily';
  } else if (tcRaw && tcRaw !== '-') {
    const [baseStr, incStr] = tcRaw.split('+');
    const totalSec = (Number(baseStr) || 0) + 40 * (Number(incStr) || 0);
    if (totalSec > 0 && totalSec < 180) timeClass = 'bullet';
    else if (totalSec >= 180 && totalSec < 600) timeClass = 'blitz';
  }

  const summaries = ['w', 'b'].reduce((result, color) => {
    const moves = finalRecords.filter((record) => record.color === color && record.classification.type !== 'book');
    const oppositeColor = color === 'w' ? 'b' : 'w';
    const isChesscom = profile === 'chesscom' || classifierProfile === 'chesscom-hybrid';
    const playerElo = game.headers[color === 'w' ? 'WhiteElo' : 'BlackElo'];
    const opponentElo = game.headers[color === 'w' ? 'BlackElo' : 'WhiteElo'];
    const accuracy = isChesscom
      ? chesscomGameAccuracy(finalRecords, color, { playerElo, fastMode: isFast })
      : lichessGameAccuracy(finalRecords, color);
    const opponentAccuracy = isChesscom
      ? chesscomGameAccuracy(finalRecords, oppositeColor, { playerElo: opponentElo, fastMode: isFast })
      : lichessGameAccuracy(finalRecords, oppositeColor);
    result[color] = {
      accuracy,
      gameRating: isChesscom
        ? chesscomEstimateGameRating(accuracy, opponentAccuracy, playerElo, opponentElo, game.headers.Result, color, { timeClass })
        : estimateGameRating(accuracy, opponentAccuracy, playerElo, opponentElo),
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
      engine: engineName,
      depth,
      verificationDepth,
      classificationMultiPv: searchMultiPv,
      ...(isFast ? { fastMode: true } : {}),
      ...(hybridMode ? { hybridMode } : {}),
      ...(syzygyStats.eligible > 0 || syzygyStats.overridden > 0 ? { syzygy: syzygyStats } : {}),
      classifierProfile: classifierProfile && classifierProfile !== 'none' ? classifierProfile : (profile || 'none'),
      ratingAdaptive: profile === 'chesscom' || classifierProfile === 'chesscom-hybrid',
      ...engineSettings,
      recheckedMoves,
      uncertainMoves
    },
    records: finalRecords,
    summaries
  };
}

module.exports = { reviewGame, applyBrilliantCap };
