// Pure algorithmic statistics builder for the Desktop & Mobile Dashboard.
// Every metric is derived strictly from real reviewed games, synced games,
// puzzle progress, opening drills, and Chess DNA profiles — zero placeholder data.

import {
  gradeMoveIconFromScore,
  gradeOverallGameForSide,
  isTacticalRecord
} from '../utils/review-metrics.js';

const DIMENSION_ROUTES = Object.freeze({
  opening: 'openings',
  openings: 'openings',
  blunders: 'training',
  tactics: 'puzzles',
  conversion: 'conversion',
  clock: 'review'
});

const CANONICAL_PILLAR_ORDER = Object.freeze(['opening', 'blunders', 'tactics', 'conversion', 'clock']);

function round1(value) {
  return Math.round(value * 10) / 10;
}

function pieceCountFromFen(fen) {
  if (!fen) return 32;
  const board = String(fen).split(' ')[0] || '';
  return (board.match(/[pnbrqkPNBRQK]/g) || []).length;
}

function collectAccountHandles(accountSync) {
  const handles = new Set();
  const accounts = Array.isArray(accountSync?.accounts) ? accountSync.accounts : [];
  for (const acc of accounts) {
    const name = String(acc?.username || '').trim().toLowerCase();
    if (name) handles.add(name);
  }
  const active = String(accountSync?.view?.username || '').trim().toLowerCase();
  if (active) handles.add(active);
  return handles;
}

export function resolveUserColorForItem(item, accountHandles = new Set()) {
  const explicit = item?.userColor || item?.playerColor;
  if (explicit === 'w' || explicit === 'b') return explicit;
  const headers = item?.review?.headers || item?.headers || {};
  const white = String(headers.White || item?.white || '').trim().toLowerCase();
  const black = String(headers.Black || item?.black || '').trim().toLowerCase();
  const itemUser = String(item?.username || '').trim().toLowerCase();
  if (itemUser) {
    if (white === itemUser && black !== itemUser) return 'w';
    if (black === itemUser && white !== itemUser) return 'b';
  }
  if (accountHandles.size > 0) {
    const whiteMatch = white && accountHandles.has(white);
    const blackMatch = black && accountHandles.has(black);
    if (whiteMatch && !blackMatch) return 'w';
    if (blackMatch && !whiteMatch) return 'b';
  }
  return 'w';
}

function outcomeForItem(item, color) {
  const raw = String(item?.result || item?.review?.headers?.Result || item?.headers?.Result || '').trim();
  if (raw === '1-0') return color === 'w' ? 'win' : 'loss';
  if (raw === '0-1') return color === 'w' ? 'loss' : 'win';
  if (raw === '1/2-1/2' || raw === '½-½') return 'draw';
  return null;
}

function itemTimestamp(item) {
  const direct = Number(item?.playedAt || item?.endTime || item?.createdAt || item?.savedAt);
  if (Number.isFinite(direct) && direct > 1e11) return direct;
  if (Number.isFinite(direct) && direct > 1e8 && direct < 1e11) return direct * 1000;
  const rawDate = String(item?.review?.headers?.UTCDate || item?.review?.headers?.Date || item?.headers?.Date || '').trim();
  const match = rawDate.match(/^(\d{4})[.\-/](\d{2})[.\-/](\d{2})/);
  if (match && match[1] !== '????') {
    const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function itemDedupKey(item) {
  const url = String(item?.url || item?.review?.headers?.Link || '').trim().toLowerCase();
  if (url) return `url:${url}`;
  const pgn = String(item?.pgn || item?.review?.pgn || '').replace(/\s+/g, ' ').trim();
  if (pgn.length > 24) return `pgn:${pgn.slice(0, 180)}:${pgn.length}`;
  if (item?.id !== undefined && item?.id !== null) return `id:${item.id}`;
  return `title:${String(item?.title || '')}:${itemTimestamp(item)}`;
}

function accuracyForReviewedItem(item, color) {
  const review = item?.review;
  if (!review) return null;
  const sideSummary = review?.summaries?.[color]?.accuracy;
  if (Number.isFinite(Number(sideSummary))) return round1(Number(sideSummary));
  const legacyAcc = color === 'b'
    ? (review?.summary?.blackAccuracy ?? review?.summary?.accuracy)
    : (review?.summary?.whiteAccuracy ?? review?.summary?.accuracy);
  if (Number.isFinite(Number(legacyAcc))) return round1(Number(legacyAcc));
  const records = Array.isArray(review?.records) ? review.records : [];
  const own = records.filter((rec) => rec?.color === color);
  const vals = own.map((rec) => Number(rec?.classification?.accuracy)).filter(Number.isFinite);
  if (!vals.length) return null;
  return round1(vals.reduce((sum, val) => sum + val, 0) / vals.length);
}

function phaseForMove(record, plyIndex) {
  const moveNum = Number(record?.moveNumber) || Math.floor(plyIndex / 2) + 1;
  if (moveNum <= 10 || record?.classification?.type === 'book') return 'opening';
  const pieces = pieceCountFromFen(record?.prevFen || record?.fen);
  if (pieces <= 14 || moveNum >= 32) return 'endgame';
  return 'middlegame';
}

function extractOpeningLabel(item) {
  const direct = String(item?.opening || item?.review?.opening?.name || item?.review?.headers?.Opening || '').trim();
  if (direct) return direct;
  const eco = String(item?.review?.headers?.ECO || item?.headers?.ECO || '').trim();
  return eco ? `ECO ${eco}` : 'Analyzed game';
}

function countOpeningDrills(openingProgress, openingDrillProgress) {
  let count = 0;
  if (openingProgress && typeof openingProgress === 'object') {
    const entries = openingProgress.cards || openingProgress.lines || openingProgress;
    if (entries && typeof entries === 'object') {
      for (const value of Object.values(entries)) {
        if (value && typeof value === 'object' && (Number(value.attempts) > 0 || Number(value.reviews) > 0 || Number(value.correct) > 0)) {
          count += 1;
        }
      }
    }
  }
  if (openingDrillProgress && typeof openingDrillProgress === 'object') {
    const entries = openingDrillProgress.lines || openingDrillProgress.drills || openingDrillProgress;
    if (entries && typeof entries === 'object') {
      for (const value of Object.values(entries)) {
        if (value && typeof value === 'object' && (Number(value.attempts) > 0 || Number(value.completed) > 0 || value.lastPracticedAt)) {
          count += 1;
        }
      }
    }
  }
  return count;
}

/**
 * Computes all algorithmically derived dashboard analytics from live state.
 */
export function computeDashboardAnalytics({
  library = [],
  games = [],
  progress = {},
  accountSync = null,
  openingProgress = null,
  openingDrillProgress = null,
  dnaProfile = null
} = {}) {
  const safeLibrary = Array.isArray(library) ? library.filter((item) => item && item.review) : [];
  const safeGames = Array.isArray(games) ? games.filter(Boolean) : [];
  const handles = collectAccountHandles(accountSync);

  // Deduplicated tracked games for overall W/D/L record
  const seen = new Set();
  const combined = [];
  for (const item of [...safeLibrary, ...safeGames]) {
    const key = itemDedupKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(item);
  }

  let wins = 0;
  let draws = 0;
  let losses = 0;
  for (const item of combined) {
    const color = resolveUserColorForItem(item, handles);
    const outcome = outcomeForItem(item, color);
    if (outcome === 'win') wins += 1;
    else if (outcome === 'loss') losses += 1;
    else if (outcome === 'draw') draws += 1;
  }
  const decidedTotal = wins + draws + losses;
  const winRate = decidedTotal > 0 ? round1((wins / decidedTotal) * 100) : null;

  // Move quality, phase accuracy, accuracy trend, and recent reviewed games
  const counts = {
    brilliant: 0,
    great: 0,
    onlyMove: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
    totalMoves: 0
  };

  const phaseAccSums = {
    opening: { sum: 0, count: 0, blunders: 0, mistakes: 0, misses: 0, brilliants: 0, greats: 0 },
    middlegame: { sum: 0, count: 0, blunders: 0, mistakes: 0, misses: 0, brilliants: 0, greats: 0 },
    endgame: { sum: 0, count: 0, blunders: 0, mistakes: 0, misses: 0, brilliants: 0, greats: 0 },
    tactics: { sum: 0, count: 0, blunders: 0, mistakes: 0, misses: 0, brilliants: 0, greats: 0 }
  };

  const reviewedAccuracies = [];
  const reviewedRows = [];
  let totalOwnBlunders = 0;

  for (const item of safeLibrary) {
    const color = resolveUserColorForItem(item, handles);
    const records = Array.isArray(item?.review?.records) ? item.review.records : [];
    const ownRecords = records.filter((rec) => rec?.color === color);
    let gameBlunders = 0;
    let gameMistakes = 0;

    ownRecords.forEach((rec, idx) => {
      const type = String(rec?.classification?.type || '');
      if (type) counts.totalMoves += 1;
      if (type === 'brilliant') counts.brilliant += 1;
      else if (type === 'great') counts.great += 1;
      else if (type === 'only-move') counts.onlyMove += 1;
      else if (type === 'best') counts.best += 1;
      else if (type === 'excellent') counts.excellent += 1;
      else if (type === 'good') counts.good += 1;
      else if (type === 'book') counts.book += 1;
      else if (type === 'inaccuracy') counts.inaccuracy += 1;
      else if (type === 'mistake') { counts.mistake += 1; gameMistakes += 1; }
      else if (type === 'miss') counts.miss += 1;
      else if (type === 'blunder') { counts.blunder += 1; gameBlunders += 1; totalOwnBlunders += 1; }

      const moveAcc = Number(rec?.classification?.accuracy);
      if (Number.isFinite(moveAcc)) {
        const phase = phaseForMove(rec, rec?.ply ?? idx * 2);
        const bucket = phaseAccSums[phase];
        bucket.sum += moveAcc;
        bucket.count += 1;
        if (type === 'blunder') bucket.blunders += 1;
        else if (type === 'mistake') bucket.mistakes += 1;
        else if (type === 'miss') bucket.misses += 1;
        else if (type === 'brilliant') bucket.brilliants += 1;
        else if (type === 'great') bucket.greats += 1;

        if (isTacticalRecord(rec)) {
          const tBucket = phaseAccSums.tactics;
          tBucket.sum += moveAcc;
          tBucket.count += 1;
          if (type === 'blunder') tBucket.blunders += 1;
          else if (type === 'mistake') tBucket.mistakes += 1;
          else if (type === 'miss') tBucket.misses += 1;
          else if (type === 'brilliant') tBucket.brilliants += 1;
          else if (type === 'great') tBucket.greats += 1;
        }
      }
    });

    const acc = accuracyForReviewedItem(item, color);
    if (acc !== null) reviewedAccuracies.push(acc);
    const overallGrade = gradeOverallGameForSide(item?.review, records, color);

    const outcome = outcomeForItem(item, color);
    const headers = item?.review?.headers || {};
    const title = item.title || `${headers.White || 'White'} vs ${headers.Black || 'Black'}`;
    const ts = itemTimestamp(item);
    reviewedRows.push({
      id: item.id || title,
      title,
      opening: extractOpeningLabel(item),
      result: outcome,
      rawResult: headers.Result || item.result || '',
      accuracy: acc,
      overallGrade,
      blunders: gameBlunders,
      mistakes: gameMistakes,
      movesCount: Math.ceil(records.length / 2),
      color,
      timestamp: ts,
      dateLabel: ts ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '',
      item
    });
  }

  const avgAccuracy = reviewedAccuracies.length > 0
    ? round1(reviewedAccuracies.reduce((sum, val) => sum + val, 0) / reviewedAccuracies.length)
    : null;

  const blundersPerGame = safeLibrary.length > 0
    ? round1(totalOwnBlunders / safeLibrary.length)
    : null;

  const overallGrade = avgAccuracy !== null
    ? gradeMoveIconFromScore(avgAccuracy, {
        blunders: blundersPerGame !== null && blundersPerGame >= 2.5 ? 2 : 0,
        brilliants: counts.brilliant,
        greats: counts.great
      })
    : null;

  const goodMoves = counts.brilliant + counts.great + counts.onlyMove + counts.best + counts.excellent + counts.good + counts.book;
  const errorMoves = counts.inaccuracy + counts.mistake + counts.miss + counts.blunder;
  const moveQuality = {
    ...counts,
    goodMoves,
    errorMoves,
    goodRate: counts.totalMoves > 0 ? round1((goodMoves / counts.totalMoves) * 100) : null,
    errorRate: counts.totalMoves > 0 ? round1((errorMoves / counts.totalMoves) * 100) : null
  };

  const buildPhaseStat = (label, bucket) => {
    const accuracy = bucket.count > 0 ? round1(bucket.sum / bucket.count) : null;
    const blunderRate = bucket.count > 0 ? bucket.blunders / bucket.count : 0;
    const grade = accuracy !== null
      ? gradeMoveIconFromScore(accuracy, {
          blunders: blunderRate >= 0.14 ? 2 : blunderRate >= 0.06 ? 1 : 0,
          brilliants: bucket.brilliants,
          greats: bucket.greats
        })
      : null;
    return {
      label,
      accuracy,
      moves: bucket.count,
      grade
    };
  };

  const phaseAccuracy = {
    opening: buildPhaseStat('Opening', phaseAccSums.opening),
    middlegame: buildPhaseStat('Middlegame', phaseAccSums.middlegame),
    endgame: buildPhaseStat('Endgame', phaseAccSums.endgame),
    tactics: buildPhaseStat('Tactics', phaseAccSums.tactics)
  };

  // Puzzle performance derived from progress
  const solvedIds = Object.keys(progress?.solved || {});
  const puzzlesSolved = solvedIds.length;
  const historyList = Array.isArray(progress?.history) ? progress.history : [];
  const totalAttempts = Number.isFinite(Number(progress?.attempts)) && Number(progress.attempts) > 0
    ? Number(progress.attempts)
    : historyList.length > 0
      ? historyList.length
      : puzzlesSolved;
  const totalCorrect = Number.isFinite(Number(progress?.correct)) && Number(progress.correct) >= 0 && Number(progress?.attempts) > 0
    ? Number(progress.correct)
    : historyList.length > 0
      ? historyList.filter((entry) => entry?.correct || entry?.solved).length
      : puzzlesSolved;
  const puzzleSolveRate = totalAttempts > 0 ? round1((Math.min(totalCorrect, totalAttempts) / totalAttempts) * 100) : null;

  // Trend series: oldest -> newest for up to 12 reviewed games with accuracy
  const trendEligible = reviewedRows
    .filter((row) => row.accuracy !== null)
    .slice(0, 12)
    .reverse();

  // Chess DNA all 5 pillars in canonical order
  const baselineElo = Number.isFinite(Number(dnaProfile?.baselineElo)) ? Math.round(Number(dnaProfile.baselineElo)) : 1200;
  const rawDimensions = Array.isArray(dnaProfile?.dimensions)
    ? dnaProfile.dimensions
    : Array.isArray(dnaProfile?.weakestFirst)
      ? dnaProfile.weakestFirst
      : [];
  const byId = new Map(rawDimensions.map((dim) => [dim.id, dim]));
  const dnaPillars = CANONICAL_PILLAR_ORDER
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((dim) => {
      const hasElo = dim.elo !== null && dim.elo !== undefined && dim.elo !== '' && Number.isFinite(Number(dim.elo));
      const elo = hasElo ? Math.round(Number(dim.elo)) : null;
      const delta = elo !== null ? elo - baselineElo : null;
      const pct = elo !== null ? Math.max(8, Math.min(100, Math.round(((elo - 400) / 2200) * 100))) : 0;
      const tone = elo === null ? 'none' : elo >= baselineElo ? 'good' : 'warn';
      return {
        id: dim.id,
        label: dim.displayLabel || dim.label || dim.id,
        elo,
        delta,
        pct,
        tone,
        route: DIMENSION_ROUTES[dim.id] || 'dna',
        sampleCount: Number(dim.sampleCount) || 0
      };
    });

  const weakestPillar = Array.isArray(dnaProfile?.weakestFirst) && dnaProfile.weakestFirst.length > 0
    ? dnaProfile.weakestFirst[0]
    : null;
  const weakestHasElo = weakestPillar && weakestPillar.elo !== null && weakestPillar.elo !== undefined && Number.isFinite(Number(weakestPillar.elo));

  return {
    overview: {
      gamesReviewed: safeLibrary.length,
      totalGamesTracked: combined.length,
      avgAccuracy,
      overallGrade,
      record: { wins, draws, losses, total: decidedTotal, winRate },
      puzzlesSolved,
      puzzleAttempts: totalAttempts,
      puzzleSolveRate,
      blundersPerGame,
      openingLinesDrilled: countOpeningDrills(openingProgress, openingDrillProgress),
      baselineElo
    },
    moveQuality,
    phaseAccuracy,
    accuracyTrend: trendEligible.map((row) => ({
      id: row.id,
      title: row.title,
      accuracy: row.accuracy,
      blunders: row.blunders,
      result: row.result,
      dateLabel: row.dateLabel
    })),
    dnaPillars,
    weakestPillar: weakestPillar
      ? {
          id: weakestPillar.id,
          label: weakestPillar.displayLabel || weakestPillar.label || weakestPillar.id,
          elo: weakestHasElo ? Math.round(Number(weakestPillar.elo)) : null,
          route: DIMENSION_ROUTES[weakestPillar.id] || 'dna'
        }
      : null,
    recentGames: reviewedRows.slice(0, 6)
  };
}
