import { Chess } from 'chess.js';
import {
  replayPgn,
  classifyMove,
  classifyMoveWithProfile,
  classifySacrificeShape,
  estimateGameRating,
  chesscomEstimateGameRating,
  lichessGameAccuracy,
  chesscomGameAccuracy,
  parsePlayerElo,
  performanceRatingFromResult,
  shouldRecheckMove,
  CLASSIFICATION_THRESHOLDS,
  estimateMaiaMoves,
  selectMaiaBotMove,
  clampElo,
  classifyGameHybrid,
  applySyzygyOverridesToRecords,
  countPiecesFromFen,
  MAX_SYZYGY_PIECES
} from '@openchesscoach/core';

export const CLIENT_BOT_PERSONAS = Object.freeze({
  beginner: Object.freeze({ id: 'beginner', name: 'Maia 600', style: 'learning and adventurous', elo: 600, depth: 6, candidateDepth: 3, variationCp: 140, mistakeChance: 0.28, maxMistakeLossCp: 450 }),
  club: Object.freeze({ id: 'club', name: 'Maia 1300', style: 'practical and resourceful', elo: 1300, depth: 8, candidateDepth: 4, variationCp: 75, mistakeChance: 0.12, maxMistakeLossCp: 280 }),
  expert: Object.freeze({ id: 'expert', name: 'Maia 1900', style: 'precise and patient', elo: 1900, depth: 11, candidateDepth: 4, variationCp: 30, mistakeChance: 0.04, maxMistakeLossCp: 140 }),
  kid: Object.freeze({ id: 'kid', name: 'Maia 400', style: 'curious and still learning', elo: 400, depth: 6, candidateDepth: 2, variationCp: 180, mistakeChance: 0.24, maxMistakeLossCp: 500 }),
  looter: Object.freeze({ id: 'looter', name: 'Maia 1100', style: 'material-minded and practical', elo: 1100, depth: 8, candidateDepth: 4, variationCp: 35, mistakeChance: 0.03, maxMistakeLossCp: 130 }),
  fan: Object.freeze({ id: 'fan', name: 'Maia 1500', style: 'well-read and steady', elo: 1500, depth: 10, candidateDepth: 4, variationCp: 22, mistakeChance: 0.025, maxMistakeLossCp: 100 }),
  captain: Object.freeze({ id: 'captain', name: 'Maia 1900', style: 'patient and tactical', elo: 1900, depth: 11, candidateDepth: 5, variationCp: 15, mistakeChance: 0.015, maxMistakeLossCp: 70 }),
  ghost: Object.freeze({ id: 'ghost', name: 'Maia 2200', style: 'quiet and highly precise', elo: 2200, depth: 12, candidateDepth: 5, variationCp: 8, mistakeChance: 0.01, maxMistakeLossCp: 40 }),
  'adapt-400': Object.freeze({ id: 'adapt-400', name: 'Spark', style: 'adaptive novice', elo: 400, adaptive: true, depth: 6, candidateDepth: 2, variationCp: 165, mistakeChance: 0.22, maxMistakeLossCp: 450 }),
  'adapt-800': Object.freeze({ id: 'adapt-800', name: 'Scout', style: 'adaptive climber', elo: 800, adaptive: true, depth: 8, candidateDepth: 3, variationCp: 105, mistakeChance: 0.14, maxMistakeLossCp: 320 }),
  'adapt-1200': Object.freeze({ id: 'adapt-1200', name: 'Tempo', style: 'adaptive club', elo: 1200, adaptive: true, depth: 10, candidateDepth: 4, variationCp: 55, mistakeChance: 0.06, maxMistakeLossCp: 180 }),
  'adapt-1600': Object.freeze({ id: 'adapt-1600', name: 'Vanguard', style: 'adaptive rival', elo: 1600, adaptive: true, depth: 11, candidateDepth: 4, variationCp: 24, mistakeChance: 0.025, maxMistakeLossCp: 100 }),
  'adapt-2000': Object.freeze({ id: 'adapt-2000', name: 'Apex', style: 'adaptive master', elo: 2000, adaptive: true, depth: 12, candidateDepth: 5, variationCp: 12, mistakeChance: 0.012, maxMistakeLossCp: 55 })
});

export function formatEvalScore(whiteCp, mateWhite, decimals = 1) {
  if (mateWhite !== undefined && Number.isFinite(mateWhite)) {
    return `#M${mateWhite}`;
  }
  const cp = Number(whiteCp || 0);
  return `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(decimals)}`;
}

export function formatLineScore(whiteCp, mateWhite) {
  if (mateWhite !== undefined && Number.isFinite(mateWhite)) {
    return `${mateWhite > 0 ? '+' : '-'}M${Math.abs(mateWhite)}`;
  }
  const cp = Number(whiteCp || 0);
  return `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
}

export function parseUciInfoLine(line) {
  if (typeof line !== 'string' || !line.startsWith('info ')) return null;
  // Ignore lowerbound/upperbound aspiration lines unless no exact score exists
  if (/\b(?:upperbound|lowerbound)\b/.test(line)) return null;
  const depthMatch = line.match(/\bdepth (\d+)/);
  const cpMatch = line.match(/\bscore cp (-?\d+)/);
  const mateMatch = line.match(/\bscore mate (-?\d+)/);
  const pvMatch = line.match(/\bpv ([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/);
  if (!depthMatch || (!cpMatch && !mateMatch) || !pvMatch) return null;

  const multipvMatch = line.match(/\bmultipv (\d+)/);
  const multipv = multipvMatch ? Number(multipvMatch[1]) : 1;
  const depth = Number(depthMatch[1]);
  const mate = mateMatch ? Number(mateMatch[1]) : undefined;
  const sideCp = cpMatch
    ? Number(cpMatch[1])
    : mate === 0
      ? -10000
      : mate > 0
        ? Math.max(100, 10000 - mate * 100)
        : -Math.max(100, 10000 - Math.abs(mate) * 100);
  const pv = pvMatch[1].trim().split(/\s+/).slice(0, 10);

  return {
    depth,
    multipv,
    sideCp,
    mate,
    bestMoveUci: pv[0] || '',
    pv
  };
}

export function formatPvAsSan(fen, pvMoves = [], maxPlies = 8) {
  try {
    const board = new Chess(fen);
    const out = [];
    for (const uci of (pvMoves || []).slice(0, maxPlies)) {
      if (typeof uci !== 'string' || uci.length < 4) break;
      const move = board.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
      if (!move) break;
      out.push(move.san);
    }
    return out;
  } catch (_error) {
    return [];
  }
}

export function terminalPositionEvaluation(fen, searchDepth = 14) {
  try {
    const board = new Chess(fen);
    if (!board.isGameOver()) return null;
    if (board.isCheckmate()) {
      const rawCp = board.turn() === 'w' ? -10000 : 10000;
      return {
        rawCp,
        score: '#M0',
        bestMoveUci: '(none)',
        bestMove: '(none)',
        pv: [],
        alternatives: [],
        depth: searchDepth,
        consistentDepth: searchDepth,
        multiPvCount: 0,
        engineName: 'Terminal',
        runtime: 'browser-worker'
      };
    }
    return {
      rawCp: 0,
      score: '0.00',
      bestMoveUci: '(none)',
      bestMove: '(none)',
      pv: [],
      alternatives: [],
      depth: searchDepth,
      consistentDepth: searchDepth,
      multiPvCount: 0,
      engineName: 'Terminal',
      runtime: 'browser-worker'
    };
  } catch (_error) {
    return null;
  }
}

export function finalizeUciSearch({
  fen,
  bestMoveUci = '',
  linesByPv = new Map(),
  fallbackSideCp = 0,
  fallbackMate = undefined,
  reachedDepth = 0,
  requestedDepth = 14,
  engineName = 'Stockfish 19 WASM (WebWorker)'
}) {
  const turn = String(fen || '').split(/\s+/)[1] === 'b' ? 'b' : 'w';
  const topLine = linesByPv.get(1) || {
    sideCp: fallbackSideCp,
    mate: fallbackMate,
    depth: reachedDepth || requestedDepth,
    bestMoveUci,
    pv: bestMoveUci ? [bestMoveUci] : []
  };
  const sideCp = topLine.sideCp;
  const mate = topLine.mate ?? fallbackMate;
  const whiteCp = turn === 'w' ? sideCp : -sideCp;
  const mateWhite = mate === undefined ? undefined : turn === 'w' ? mate : -mate;
  const targetDepth = Number.isFinite(topLine.depth) ? topLine.depth : (reachedDepth || requestedDepth);
  const rawEntries = [...linesByPv.entries()].sort(([left], [right]) => left - right);
  const consistentEntries = rawEntries.filter(([, entry]) => !Number.isFinite(entry.depth) || entry.depth >= targetDepth - 1);
  const chosenEntries = consistentEntries.length ? consistentEntries : rawEntries;

  const alternatives = chosenEntries.map(([rank, entry]) => ({
    rank,
    rawCp: turn === 'w' ? entry.sideCp : -entry.sideCp,
    bestMoveUci: entry.bestMoveUci,
    depth: entry.depth,
    ...(Array.isArray(entry.pv) && entry.pv.length ? { pv: entry.pv } : {}),
    ...(entry.mate === undefined ? {} : { mate: turn === 'w' ? entry.mate : -entry.mate })
  }));

  const resolvedBest = bestMoveUci && bestMoveUci !== '(none)' ? bestMoveUci : (topLine.bestMoveUci || '');
  return {
    rawCp: whiteCp,
    score: formatEvalScore(whiteCp, mateWhite, 1),
    bestMove: resolvedBest,
    bestMoveUci: resolvedBest,
    ...(Array.isArray(topLine.pv) && topLine.pv.length ? { pv: topLine.pv } : {}),
    alternatives,
    consistentDepth: targetDepth,
    multiPvCount: alternatives.length,
    depth: reachedDepth || targetDepth || requestedDepth,
    engineName,
    runtime: 'browser-worker',
    settings: { threads: 1, hashMb: 16, runtime: 'browser-worker' }
  };
}

async function runWorkQueue(items, concurrency, workerFn, signal) {
  const limit = Math.max(1, Math.min(concurrency || 1, items.length || 1));
  let cursor = 0;
  let stopped = false;
  let firstError = null;
  const results = new Array(items.length);
  const runners = Array.from({ length: limit }, async () => {
    while (!stopped && cursor < items.length) {
      if (signal?.aborted) {
        const abortErr = new Error('Analysis cancelled');
        abortErr.name = 'AbortError';
        if (!stopped) {
          stopped = true;
          firstError = abortErr;
        }
        break;
      }
      const idx = cursor++;
      try {
        results[idx] = await workerFn(items[idx], idx);
      } catch (error) {
        if (!stopped) {
          stopped = true;
          firstError = error;
        }
        break;
      }
    }
  });
  await Promise.all(runners);
  if (stopped) throw firstError;
  return results;
}

export function applyClientBrilliantCap(records, maxPerGame = CLASSIFICATION_THRESHOLDS.brilliant.maxPerGame) {
  let brilliantCount = 0;
  for (const record of records) {
    if (record.classification?.type !== 'brilliant') continue;
    brilliantCount += 1;
    if (brilliantCount <= maxPerGame) continue;
    const fallbackType = record.classification.baseType || 'best';
    record.classification = {
      ...record.classification,
      type: fallbackType,
      brilliantLimit: `Per-game Brilliant cap of ${maxPerGame}; earlier Brilliant moves were kept`
    };
    if (record.verification) {
      record.verification = { ...record.verification, confirmedType: fallbackType };
    }
  }
  return records;
}

export function parseTimeClassFromHeader(timeControl) {
  const raw = String(timeControl || '').trim();
  if (!raw || raw === '-' || raw === '?') return 'rapid';
  if (raw.includes('/')) return 'daily';
  const match = raw.match(/^(\d+)(?:\+(\d+))?$/);
  if (!match) return 'rapid';
  const base = Number(match[1]);
  const inc = Number(match[2] || 0);
  const estTotal = base + inc * 40;
  if (estTotal < 180) return 'bullet';
  if (estTotal < 600) return 'blitz';
  return 'rapid';
}

export function buildReviewSummaries(records, headers = {}, { profile, classifierProfile, fastMode = false } = {}) {
  const isChesscom = profile === 'chesscom' || classifierProfile === 'chesscom' || classifierProfile === 'chesscom-hybrid';
  const timeClass = parseTimeClassFromHeader(headers?.TimeControl);
  return ['w', 'b'].reduce((result, color) => {
    const moves = records.filter((record) => record.color === color && record.classification?.type !== 'book');
    const oppositeColor = color === 'w' ? 'b' : 'w';
    const playerElo = headers?.[color === 'w' ? 'WhiteElo' : 'BlackElo'];
    const opponentElo = headers?.[color === 'w' ? 'BlackElo' : 'WhiteElo'];
    const accuracy = isChesscom
      ? chesscomGameAccuracy(records, color, { playerElo, fastMode })
      : lichessGameAccuracy(records, color);
    const opponentAccuracy = isChesscom
      ? chesscomGameAccuracy(records, oppositeColor, { playerElo: opponentElo, fastMode })
      : lichessGameAccuracy(records, oppositeColor);
    result[color] = {
      accuracy,
      gameRating: isChesscom
        ? chesscomEstimateGameRating(accuracy, opponentAccuracy, playerElo, opponentElo, headers?.Result, color, { timeClass })
        : estimateGameRating(accuracy, opponentAccuracy, playerElo, opponentElo),
      performanceRating: performanceRatingFromResult(opponentElo, headers?.Result, color),
      averageCentipawnLoss: Number(moves.length
        ? moves.reduce((sum, record) => sum + Number(record.classification?.centipawnLoss || 0), 0) / moves.length
        : 0).toFixed(1),
      counts: moves.reduce((counts, record) => {
        const type = record.classification?.type;
        if (type) counts[type] = (counts[type] || 0) + 1;
        return counts;
      }, {})
    };
    return result;
  }, {});
}

export function countEligibleSyzygyPlies(records) {
  if (!Array.isArray(records)) return 0;
  let count = 0;
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec?.prevFen || !rec?.uci) continue;
    if (rec.classification?.type === 'book') continue;
    if (countPiecesFromFen(rec.prevFen) <= MAX_SYZYGY_PIECES) count += 1;
  }
  return count;
}

export async function reconcileReviewSyzygy(review, { signal, syzygyOptions = null } = {}) {
  if (!review || !Array.isArray(review.records)) return { review, syzygy: { enabled: true, eligible: 0, probed: 0, overridden: 0, offlineFallback: false, status: 'none' } };
  const nextRecords = review.records.map((rec) => ({
    ...rec,
    ...(rec.classification ? { classification: { ...rec.classification } } : {}),
    ...(rec.verification ? { verification: { ...rec.verification } } : {})
  }));
  const res = await applySyzygyOverridesToRecords(nextRecords, {
    signal,
    ...(syzygyOptions && typeof syzygyOptions === 'object' ? syzygyOptions : {})
  });
  const syzygy = {
    enabled: true,
    probing: false,
    ...res,
    status: res.offlineFallback ? 'offline' : (res.eligible > 0 ? 'verified' : 'none')
  };
  const classifierProfile = review.analysisSettings?.classifierProfile;
  const profile = classifierProfile === 'chesscom-hybrid' ? 'chesscom' : (classifierProfile !== 'none' ? classifierProfile : undefined);
  const fastMode = Boolean(review.analysisSettings?.fastMode);
  const summaries = buildReviewSummaries(nextRecords, review.headers || {}, { profile, classifierProfile, fastMode });
  const patchedReview = {
    ...review,
    records: nextRecords,
    summaries,
    analysisSettings: {
      ...(review.analysisSettings || {}),
      syzygy
    }
  };
  return { review: patchedReview, syzygy };
}

export async function reviewGameInClient(
  pgn,
  depth = 14,
  analyzeFn,
  {
    concurrency = 2,
    signal,
    classifierProfile,
    onProgress,
    fastMode = false,
    multiPv = fastMode ? 1 : 3,
    useHybridMl = false,
    enableSyzygy = true,
    deferSyzygy = false,
    onSyzygyUpdate = null,
    syzygyOptions = null
  } = {}
) {
  if (typeof analyzeFn !== 'function') throw new TypeError('An analysis function is required');
  const isFast = Boolean(fastMode) || Number(multiPv) === 1;
  const searchMultiPv = isFast ? 1 : 3;
  const isHybridProfile = classifierProfile === 'chesscom-hybrid' || Boolean(useHybridMl) || isFast;
  const baseProfile = classifierProfile === 'chesscom-hybrid'
    ? 'chesscom'
    : (classifierProfile && classifierProfile !== 'none' ? classifierProfile : undefined);
  const profile = baseProfile;
  const game = replayPgn(pgn);
  if (!game.records.length) throw new Error('The PGN does not contain any playable moves.');
  const whiteElo = parsePlayerElo(game.headers?.WhiteElo);
  const blackElo = parsePlayerElo(game.headers?.BlackElo);
  const records = game.records.map((record) => {
    const elo = record.color === 'w' ? whiteElo : blackElo;
    return elo !== null ? { ...record, playerElo: elo } : { ...record };
  });
  const initialResults = [];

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
    const search = Promise.resolve().then(() => analyzeFn(fen, searchDepth, undefined, signal, multiPv));
    searchCache.set(key, search);
    return search;
  };

  const verificationResults = new Map();
  const verificationDepth = isFast ? depth : Math.min(18, depth + 2);
  // Long games can flag most plies for a second look. Verify the costliest
  // ones only, so a Standard review still finishes in a few minutes.
  const MAX_VERIFICATION_MOVES = 40;
  let finalRecords;
  let recheckedMoves = 0;
  let uncertainMoves = 0;
  let engineName = 'Stockfish 19 WASM (WebWorker)';

  try {
    let completedPositions = 0;
    const totalPositions = records.length + 1;
    await runWorkQueue(records, concurrency, async (record) => {
      const res = await memoAnalyze(record.prevFen, depth, searchMultiPv);
      completedPositions += 1;
      onProgress?.({ phase: 'initial', done: completedPositions, total: totalPositions });
      return res;
    }, signal);
    await memoAnalyze(records[records.length - 1].fen, depth, 1);
    completedPositions += 1;
    onProgress?.({ phase: 'initial', done: completedPositions, total: totalPositions });

    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const before = await memoAnalyze(record.prevFen, depth, searchMultiPv);
      const after = await memoAnalyze(record.fen, depth, 1);
      const classification = classifyMove(record, index, records, before, after, profile);
      initialResults[index] = { before, after, classification };
      records[index] = { ...record, engineBefore: before, engineAfter: after, classification };
    }

    const recheckCandidates = isFast ? [] : records.map((_, index) => index).filter((index) => {
      const cls = initialResults[index].classification;
      const isSharpTactical = cls?.sharpness?.level === 'razor' && ['inaccuracy', 'mistake', 'best'].includes(cls.type);
      return shouldRecheckMove(cls) || isSharpTactical;
    });
    const recheckIndexes = recheckCandidates
      .sort((a, b) => Number(initialResults[b].classification?.loss || 0) - Number(initialResults[a].classification?.loss || 0))
      .slice(0, MAX_VERIFICATION_MOVES);
    let verifiedMoves = 0;
    if (recheckIndexes.length) onProgress?.({ phase: 'verify', done: 0, total: recheckIndexes.length });

    await runWorkQueue(recheckIndexes, concurrency, async (index) => {
      const record = records[index];
      const before = await memoAnalyze(record.prevFen, verificationDepth, searchMultiPv);
      const after = await memoAnalyze(record.fen, verificationDepth, 1);
      verificationResults.set(index, { before, after });
      verifiedMoves += 1;
      onProgress?.({ phase: 'verify', done: verifiedMoves, total: recheckIndexes.length });
    }, signal);

    finalRecords = records.map((record) => ({ ...record }));
    for (let index = 0; index < finalRecords.length; index += 1) {
      const record = finalRecords[index];
      const verification = verificationResults.get(index);
      const before = verification?.before || initialResults[index].before;
      const after = verification?.after || initialResults[index].after;
      let classification = classifyMove(record, index, finalRecords, before, after, profile);
      const initialClassification = initialResults[index].classification;
      const initialType = initialClassification.type;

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

    engineName = initialResults.find((result) => result?.before?.engineName)?.before.engineName || 'Stockfish 19 WASM (WebWorker)';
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

  applyClientBrilliantCap(finalRecords);

  // Remote 7-piece Syzygy WDL override with IndexedDB cache & graceful offline fallback.
  // When `deferSyzygy` is true (interactive UI), return immediately using pure-JS
  // classifications and reconcile <=7-piece tablebases asynchronously in-place.
  const eligibleSyzygy = enableSyzygy ? countEligibleSyzygyPlies(finalRecords) : 0;
  let syzygyStats = {
    enabled: Boolean(enableSyzygy),
    probing: Boolean(enableSyzygy && deferSyzygy && eligibleSyzygy > 0),
    eligible: eligibleSyzygy,
    probed: 0,
    overridden: 0,
    offlineFallback: false,
    status: !enableSyzygy || eligibleSyzygy === 0 ? 'none' : (deferSyzygy ? 'probing' : 'verified')
  };
  if (enableSyzygy && !deferSyzygy && eligibleSyzygy > 0) {
    const res = await applySyzygyOverridesToRecords(finalRecords, {
      signal,
      ...(syzygyOptions && typeof syzygyOptions === 'object' ? syzygyOptions : {})
    });
    syzygyStats = {
      enabled: true,
      probing: false,
      ...res,
      status: res.offlineFallback ? 'offline' : 'verified'
    };
  }

  const summaries = buildReviewSummaries(finalRecords, game.headers || {}, {
    profile,
    classifierProfile,
    fastMode: isFast
  });

  const reviewPayload = {
    pgn,
    headers: game.headers,
    finalFen: game.finalFen,
    analysisSettings: {
      engine: engineName,
      runtime: 'browser-worker',
      depth,
      verificationDepth,
      classificationMultiPv: searchMultiPv,
      fastMode: isFast,
      ...(hybridMode ? { hybridMode } : {}),
      syzygy: syzygyStats,
      classifierProfile: classifierProfile && classifierProfile !== 'none' ? classifierProfile : (profile || 'none'),
      ratingAdaptive: profile === 'chesscom' || classifierProfile === 'chesscom-hybrid',
      recheckedMoves,
      uncertainMoves
    },
    records: finalRecords,
    summaries
  };

  if (enableSyzygy && deferSyzygy && eligibleSyzygy > 0) {
    void reconcileReviewSyzygy(reviewPayload, { signal, syzygyOptions })
      .then(({ review: patched, syzygy }) => {
        if (!signal?.aborted) onSyzygyUpdate?.(patched, syzygy);
      })
      .catch(() => {
        const offlineSyzygy = { ...syzygyStats, probing: false, offlineFallback: true, status: 'offline' };
        if (!signal?.aborted) {
          onSyzygyUpdate?.({
            ...reviewPayload,
            analysisSettings: { ...reviewPayload.analysisSettings, syzygy: offlineSyzygy }
          }, offlineSyzygy);
        }
      });
  }

  return reviewPayload;
}

export async function deepAnalyzeInClient(
  { fen, prevFen, playedUci = '', san = '', ply = 1, depth = 20, multiPv = 3, classifierProfile = 'chesscom', playerElo } = {},
  analyzeFn,
  { signal, onUpdate } = {}
) {
  if (typeof analyzeFn !== 'function') throw new TypeError('An analysis function is required');
  const clampedDepth = Math.max(12, Math.min(24, Number(depth) || 20));
  const clampedMultiPv = Math.max(1, Math.min(3, Number(multiPv) || 3));
  const validPlayed = typeof playedUci === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(playedUci) ? playedUci : '';
  let hasPrev = false;
  if (prevFen) {
    try { new Chess(prevFen); hasPrev = true; } catch (_error) { hasPrev = false; }
  }

  const afterResult = await analyzeFn(fen, clampedDepth, onUpdate, signal, clampedMultiPv);
  const beforeResult = hasPrev && validPlayed
    ? await analyzeFn(prevFen, clampedDepth, undefined, signal, clampedMultiPv)
    : null;

  const lines = (Array.isArray(afterResult.alternatives) && afterResult.alternatives.length
    ? afterResult.alternatives
    : [{ rank: 1, rawCp: afterResult.rawCp, mate: afterResult.mate, bestMoveUci: afterResult.bestMoveUci, depth: afterResult.depth, pv: afterResult.pv || [afterResult.bestMoveUci] }]
  ).map((line, idx) => ({
    rank: line.rank || idx + 1,
    rawCp: line.rawCp,
    mate: line.mate,
    score: formatLineScore(line.rawCp, line.mate),
    depth: line.depth || afterResult.depth,
    bestMoveUci: line.bestMoveUci,
    pv: Array.isArray(line.pv) ? line.pv : (line.bestMoveUci ? [line.bestMoveUci] : []),
    pvSan: formatPvAsSan(fen, Array.isArray(line.pv) ? line.pv : [line.bestMoveUci], 8)
  }));

  let reclassification = null;
  let sacrificeShape = null;
  if (hasPrev && validPlayed && beforeResult) {
    try {
      const prevBoard = new Chess(prevFen);
      const moved = prevBoard.move({
        from: validPlayed.slice(0, 2),
        to: validPlayed.slice(2, 4),
        ...(validPlayed[4] ? { promotion: validPlayed[4] } : {})
      });
      if (moved) {
        const parsedElo = parsePlayerElo(playerElo);
        const record = {
          ply: Number(ply || 1),
          moveNumber: Math.max(1, Math.ceil(Number(ply || 1) / 2)),
          color: moved.color,
          san: san || moved.san,
          uci: validPlayed,
          captured: moved.captured,
          prevFen,
          fen: prevBoard.fen(),
          ...(parsedElo !== null ? { playerElo: parsedElo } : {})
        };
        const profile = classifierProfile && classifierProfile !== 'none' ? classifierProfile : undefined;
        const classified = classifyMoveWithProfile(record, 0, [record], beforeResult, afterResult, profile);
        const sac = classifySacrificeShape(record, afterResult, { minMovedPieceCp: 300 });
        reclassification = {
          type: classified.type,
          baseType: classified.baseType,
          cpl: classified.centipawnLoss,
          winDrop: classified.winDrop,
          ...(classified.ratingPolicy ? { ratingPolicy: classified.ratingPolicy } : {}),
          bestMoveUci: beforeResult.bestMoveUci,
          bestMoveSan: formatPvAsSan(prevFen, [beforeResult.bestMoveUci], 1)[0] || beforeResult.bestMoveUci,
          sharpness: classified.sharpness || null,
          multiPv: classified.multiPv || null,
          beforeLines: (beforeResult.alternatives || []).map((line, idx) => ({
            rank: line.rank || idx + 1,
            rawCp: line.rawCp,
            score: formatLineScore(line.rawCp, line.mate),
            bestMoveUci: line.bestMoveUci,
            pvSan: formatPvAsSan(prevFen, line.pv || [line.bestMoveUci], 6)
          }))
        };
        sacrificeShape = sac ? sac.shape : null;
      }
    } catch (_error) {
      // Keep base deep analysis even if reclassification fails.
    }
  }

  return {
    fen,
    depth: afterResult.depth || clampedDepth,
    requestedDepth: clampedDepth,
    multiPv: lines.length,
    rawCp: afterResult.rawCp,
    score: afterResult.score,
    bestMove: afterResult.bestMove,
    bestMoveUci: afterResult.bestMoveUci,
    pv: afterResult.pv || lines[0]?.pv || [],
    pvSan: lines[0]?.pvSan || [],
    lines,
    reclassification,
    sacrificeShape,
    engineName: afterResult.engineName || 'Stockfish 19 WASM (WebWorker)',
    runtime: 'browser-worker'
  };
}

export async function compareMaiaInClient(
  { fen, targetElo = 1500, engineLines = [], playedUci = '' } = {},
  analyzeFn,
  fetchExplorerFn,
  { signal } = {}
) {
  const elo = clampElo(targetElo ?? 1500);
  let resolvedEngineLines = Array.isArray(engineLines) ? engineLines : [];
  const explorerPromise = typeof fetchExplorerFn === 'function'
    ? fetchExplorerFn(fen, elo, signal).catch(() => [])
    : Promise.resolve([]);

  if (!resolvedEngineLines.length && typeof analyzeFn === 'function') {
    try {
      const quick = await analyzeFn(fen, 12, undefined, signal, 3);
      resolvedEngineLines = Array.isArray(quick?.alternatives) && quick.alternatives.length
        ? quick.alternatives
        : (quick?.bestMoveUci ? [{ bestMoveUci: quick.bestMoveUci, rawCp: quick.rawCp, pv: quick.pv }] : []);
    } catch (_error) {
      // Fall back to Maia cognitive prior + explorer moves.
    }
  }
  const explorerMoves = await explorerPromise;
  const comparison = estimateMaiaMoves({
    fen,
    targetElo: elo,
    engineLines: resolvedEngineLines,
    explorerMoves,
    playedUci: String(playedUci || '').trim()
  });
  return { ...comparison, runtime: 'browser-worker' };
}

function randomUnit(random) {
  const value = Number(random());
  return Number.isFinite(value) ? Math.max(0, Math.min(0.999999999, value)) : 0;
}

function toUci(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

function botDialogue(persona, move) {
  if (move.san.includes('#')) return 'That should be checkmate.';
  if (move.san.includes('+')) return 'Check — let us see how you handle it.';
  if (move.flags.includes('k') || move.flags.includes('q')) return 'King to safety and connecting the rooks.';
  if (move.captured) return 'Capturing that piece shifts the balance.';
  if (persona.id === 'beginner' || persona.id === 'kid') return 'Let us see how this idea plays out.';
  if (persona.id === 'expert' || persona.id === 'captain' || persona.id === 'ghost') return 'Quietly improving the position.';
  return 'A practical move. Your turn.';
}

function adaptiveDepthForElo(elo, fallbackDepth) {
  if (!Number.isFinite(elo)) return fallbackDepth;
  if (elo <= 650) return 6;
  if (elo <= 1150) return 8;
  if (elo <= 1550) return 10;
  if (elo <= 1900) return 11;
  return 12;
}

export async function selectClientBotMove({ fen, personaId, tilt = 0, targetElo: requestedTargetElo } = {}, analyzeFn, options = {}) {
  const persona = CLIENT_BOT_PERSONAS[personaId];
  if (!persona) throw new Error(`Unknown personaId: ${personaId}`);
  if (typeof analyzeFn !== 'function') throw new TypeError('An analysis function is required');

  const game = new Chess(fen);
  if (game.isGameOver()) throw new Error('No legal moves in this position');

  const numericRequested = Number(requestedTargetElo);
  const targetElo = persona.adaptive && Number.isFinite(numericRequested)
    ? Math.max(400, Math.min(2200, Math.round(numericRequested)))
    : (persona.elo || 1500);
  const searchDepth = persona.adaptive ? adaptiveDepthForElo(targetElo, persona.depth) : persona.depth;

  const explorerPromise = typeof options.fetchExplorerFn === 'function'
    ? options.fetchExplorerFn(game.fen(), targetElo, options.signal).catch(() => [])
    : Promise.resolve([]);

  const root = await analyzeFn(game.fen(), searchDepth, undefined, options.signal, 3);
  const explorerMoves = await explorerPromise;
  const engineLines = Array.isArray(root?.alternatives) && root.alternatives.length
    ? root.alternatives
    : (root?.bestMoveUci || root?.bestMove
        ? [{ bestMoveUci: root.bestMoveUci || root.bestMove, rawCp: root.rawCp, pv: root.pv }]
        : []);

  const maiaChoice = selectMaiaBotMove({
    fen: game.fen(),
    targetElo,
    engineLines,
    explorerMoves,
    tilt,
    ...(typeof options.random === 'function' ? { random: options.random } : {})
  });
  if (!maiaChoice?.move) throw new Error('Maia bot returned no legal move');

  const resultingGame = new Chess(game.fen());
  const played = resultingGame.move({
    from: maiaChoice.move.from,
    to: maiaChoice.move.to,
    ...(maiaChoice.move.promotion ? { promotion: maiaChoice.move.promotion } : {})
  });
  if (!played) throw new Error('Maia bot selected an illegal move');

  return {
    persona: { id: persona.id, name: persona.name, style: persona.style, elo: targetElo, adaptive: Boolean(persona.adaptive) },
    move: {
      uci: toUci(played),
      san: played.san,
      from: played.from,
      to: played.to,
      ...(played.promotion ? { promotion: played.promotion } : {}),
      ...(played.captured ? { captured: played.captured } : {})
    },
    fen: resultingGame.fen(),
    rawCp: root?.rawCp ?? 0,
    maiaElo: maiaChoice.elo,
    maiaSource: maiaChoice.source,
    probability: maiaChoice.probability,
    dialogue: botDialogue(persona, played),
    runtime: 'browser-worker'
  };
}

export async function explainMoveInClient({ fen, moveUci, depth = 12 } = {}, analyzeFn, { signal } = {}) {
  const cleanFen = String(fen || '').trim();
  const uci = String(moveUci || '').trim();
  if (!cleanFen || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
    throw new Error('A valid position and legal move are required.');
  }
  const position = new Chess(cleanFen);
  const move = position.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    ...(uci[4] ? { promotion: uci[4] } : {})
  });
  if (!move) throw new Error('Illegal move for this position.');
  const clampedDepth = Math.max(6, Math.min(20, Number(depth) || 12));
  const before = await analyzeFn(cleanFen, clampedDepth, undefined, signal, 1);
  const after = await analyzeFn(position.fen(), clampedDepth, undefined, signal, 1);
  const sideFactor = move.color === 'w' ? 1 : -1;
  const sideGain = (Number(after.rawCp || 0) - Number(before.rawCp || 0)) * sideFactor;
  const agreesWithEngine = before.bestMoveUci === uci;
  const evidence = {
    move: move.san,
    solutionUci: uci,
    engineMove: before.bestMoveUci,
    agreesWithEngine,
    depth: clampedDepth,
    beforeWhiteScore: before.score,
    afterWhiteScore: after.score,
    sideToMove: move.color === 'w' ? 'White' : 'Black',
    positionFen: cleanFen,
    afterMoveFen: position.fen(),
    sideEvaluationChange: `${sideGain >= 0 ? '+' : ''}${(sideGain / 100).toFixed(1)}`,
    givesCheck: move.san.includes('+') || move.san.includes('#'),
    captured: move.captured || null,
    promotion: move.promotion || null
  };
  const reasons = [];
  if (evidence.givesCheck) reasons.push('It gives check, forcing the opponent to address the king threat.');
  if (evidence.captured) reasons.push(`It captures a ${evidence.captured}.`);
  if (evidence.promotion) reasons.push(`It promotes the pawn to a ${evidence.promotion}.`);
  const engineNote = agreesWithEngine
    ? `Stockfish WebWorker also selects ${move.san} as its top move at depth ${clampedDepth}.`
    : `The puzzle solution is ${move.san}; at depth ${clampedDepth}, Stockfish WebWorker prefers ${before.bestMoveUci || 'another move'}.`;
  const evaluationNote = `The evaluation for ${evidence.sideToMove} shifts from ${before.score} to ${after.score}.`;
  return {
    provider: 'local',
    explanation: [engineNote, evaluationNote, ...reasons, 'Use the analysis board to test the opponent’s strongest reply.'].join(' '),
    evidence,
    runtime: 'browser-worker'
  };
}

export function answerLocalCoachInClient({ question = '', review = null } = {}) {
  const lowered = String(question || '').trim().toLowerCase();
  const records = Array.isArray(review?.records) ? review.records : [];
  if (!records.length) {
    return {
      provider: 'local',
      reply: 'No reviewed game is loaded yet. Import and review a game first, then I can point to your biggest mistake and training priority. Until then, practise candidate moves, checks, captures, and threats in short tactics.',
      runtime: 'browser-local'
    };
  }
  const critical = records.filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type));
  const biggest = [...critical].sort((a, b) => Number(b.classification?.winDrop || 0) - Number(a.classification?.winDrop || 0))[0];
  let reply = 'I can explain this review, identify your biggest error, or suggest a training priority. Ask about a move, opening, or recurring pattern.';
  if (lowered.includes('biggest') || lowered.includes('mistake') || lowered.includes('blunder')) {
    reply = biggest
      ? `Your largest reviewed problem was ${biggest.moveNumber}${biggest.color === 'w' ? '.' : '...'} ${biggest.san}, classified as ${biggest.classification.type} with a ${Number(biggest.classification.winDrop || 0).toFixed(1)}% expected-score drop. Try the position again and compare your move with ${biggest.classification.bestMove || biggest.bestMoveUci || 'the engine suggestion'}.`
      : 'No mistakes or blunders were found in the saved reviews available to me. Focus on consistency and compare positions where the evaluation changed sharply.';
  } else if (lowered.includes('opening')) {
    reply = 'Review the first move where your play leaves a familiar opening pattern. Ask what the move was trying to achieve, then compare development, center control, and king safety with the engine suggestion.';
  } else if (lowered.includes('accuracy')) {
    reply = `The current review reports ${review?.summaries?.w?.accuracy ?? '—'}% White accuracy and ${review?.summaries?.b?.accuracy ?? '—'}% Black accuracy across ${records.length} plies. Accuracy is a summary; the critical-move list explains where it was earned or lost.`;
  } else if (['improve', 'quickest', 'next', 'priority', 'train'].some((term) => lowered.includes(term))) {
    const counts = critical.reduce((result, record) => {
      const type = record.classification?.type;
      result[type] = (result[type] || 0) + 1;
      return result;
    }, {});
    const pattern = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    reply = biggest
      ? `Start with ${pattern?.[0] || biggest.classification.type} positions: this review has ${pattern?.[1] || 1} of them, and the largest evaluation drop was ${biggest.moveNumber}${biggest.color === 'w' ? '.' : '...'} ${biggest.san}. Practice that position before adding more opening memorization.`
      : 'This review has no critical errors to target. Keep reviewing your games and focus on candidate moves, checks, captures, and threats before each decision.';
  }
  return { provider: 'local', reply, runtime: 'browser-local' };
}

