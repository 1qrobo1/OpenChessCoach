// Chess DNA (Elo-based) and player performance profile builder.
// Converts the five core Chess DNA dimensions (Openings, Blunders, Tactics,
// Conversion, Clock) into calibrated Elo ratings relative to the player's
// rating baseline, plus builds the Last-30 streak strip, 12-week Activity
// heatmap, Rating curve, and Tactics collection from saved games/reviews.

import { buildDnaReport } from './dna.js';
import { buildAnalyzedGameDataset, cachedDetectMoveMotifs } from './dna-game-analyzer.js';
import { parseClockComments } from '../utils/chess.js';

export const DNA_PILLAR_ORDER = Object.freeze(['opening', 'blunders', 'tactics', 'conversion', 'clock']);

export const DNA_DIMENSION_LABELS = Object.freeze({
  opening: 'Openings',
  blunders: 'Blunders',
  tactics: 'Tactics',
  conversion: 'Conversion',
  clock: 'Clock'
});

const ERROR_TYPES = new Set(['inaccuracy', 'mistake', 'blunder', 'miss']);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function roundTo5(value) {
  return Math.round(value / 5) * 5;
}

function parseHeaderDateMs(raw) {
  const value = String(raw || '').trim();
  const match = value.match(/^(\d{4})[.\-/](\d{2})[.\-/](\d{2})/);
  if (!match || match[1] === '????') return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? ms : null;
}

export function gameTimestampMs(entry) {
  const explicit = Number(entry?.playedAt || entry?.endTime || entry?.createdAt || entry?.id);
  if (Number.isFinite(explicit) && explicit > 1e11) return explicit;
  if (Number.isFinite(explicit) && explicit > 1e8 && explicit < 1e11) return explicit * 1000;
  const headers = entry?.review?.headers || entry?.headers || {};
  const fromHeader = parseHeaderDateMs(headers.UTCDate || headers.Date);
  if (fromHeader !== null) return fromHeader;
  return null;
}

export function classifyTimeControl(raw) {
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return 'other';
  if (text.includes('bullet')) return 'bullet';
  if (text.includes('blitz')) return 'blitz';
  if (text.includes('rapid')) return 'rapid';
  if (text.includes('classical')) return 'classical';
  if (text.includes('daily')) return 'daily';
  const minMatch = text.match(/^(\d+)\s*min/);
  if (minMatch) {
    const secs = Number(minMatch[1]) * 60;
    if (secs < 180) return 'bullet';
    if (secs < 600) return 'blitz';
    if (secs < 1800) return 'rapid';
    return 'classical';
  }
  const [baseStr, incStr = '0'] = text.split('+');
  const base = Number(baseStr);
  const inc = Number(incStr);
  if (!Number.isFinite(base) || base <= 0) return 'other';
  const total = base + (Number.isFinite(inc) ? inc : 0) * 40;
  if (total < 180) return 'bullet';
  if (total < 600) return 'blitz';
  if (total < 1800) return 'rapid';
  return 'classical';
}

export function filterDnaEntries(entries = [], { timeControl = 'all', rangeDays = 90, now = new Date() } = {}) {
  const cutoffMs = rangeDays && Number.isFinite(Number(rangeDays))
    ? now.getTime() - Number(rangeDays) * 86_400_000
    : 0;
  return (Array.isArray(entries) ? entries : []).filter((entry) => {
    const tcRaw = entry?.timeControl || entry?.review?.headers?.TimeControl || entry?.headers?.TimeControl || '';
    if (timeControl && timeControl !== 'all') {
      if (classifyTimeControl(tcRaw) !== timeControl) return false;
    }
    if (cutoffMs > 0) {
      const ts = gameTimestampMs(entry);
      if (ts !== null && ts < cutoffMs) return false;
    }
    return true;
  });
}

function resolvePlayerColor(item) {
  const explicit = item?.userColor || item?.playerColor;
  if (explicit === 'w' || explicit === 'b') return explicit;
  const username = String(item?.username || '').trim().toLowerCase();
  const headers = item?.review?.headers || item?.headers || {};
  if (username) {
    if (String(headers.White || '').trim().toLowerCase() === username) return 'w';
    if (String(headers.Black || '').trim().toLowerCase() === username) return 'b';
  }
  return 'w';
}

function outcomeForColor(result, color) {
  const clean = String(result || '').trim();
  if (clean === '1-0') return color === 'w' ? 'win' : 'loss';
  if (clean === '0-1') return color === 'w' ? 'loss' : 'win';
  if (clean === '1/2-1/2' || clean === '½-½') return 'draw';
  return null;
}

function playerEloFromHeaders(headers, color) {
  const raw = color === 'w' ? headers?.WhiteElo : headers?.BlackElo;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 100 && num <= 3500 ? Math.round(num) : null;
}

function opponentEloFromHeaders(headers, color) {
  const raw = color === 'w' ? headers?.BlackElo : headers?.WhiteElo;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 100 && num <= 3500 ? Math.round(num) : null;
}

/**
 * Maps a 0..100 performance score into a calibrated Elo rating anchored around
 * the player's baseline rating. A score of 65 tracks the baseline Elo; stronger
 * dimensions rise above baseline (up to +320 Elo) and weaker dimensions drop
 * below baseline (down to -380 Elo), clamped to [400, 2900].
 */
export function scoreToElo(score0to100, baselineElo = 1200) {
  if (score0to100 === null || score0to100 === undefined || score0to100 === '') return null;
  const num = Number(score0to100);
  if (!Number.isFinite(num)) return null;
  const anchor = Number.isFinite(Number(baselineElo)) && Number(baselineElo) >= 300
    ? Number(baselineElo)
    : 1200;
  const offset = (clamp(num, 0, 100) - 65) * 6.5;
  return clamp(roundTo5(anchor + offset), 400, 2900);
}

/**
 * Estimates percentile standing (Top X.X%) on a standard rapid/blitz chess pool
 * bell curve (mean ~860, sd ~310) for display next to the player's Elo.
 */
export function topPercentForElo(elo) {
  const rating = Number(elo);
  if (!Number.isFinite(rating) || rating <= 0) return null;
  const z = (rating - 860) / 310;
  const tail = 1 / (1 + Math.exp(1.702 * z));
  const pct = clamp(tail * 100, 0.1, 99.5);
  return pct < 10 ? Number(pct.toFixed(1)) : Math.round(pct);
}

function parseClockValues(pgn) {
  return parseClockComments(pgn || '').map((clk) => {
    const parts = String(clk || '').split(':').map(Number);
    return parts.length && parts.every(Number.isFinite) ? parts.reduce((a, b) => a * 60 + b, 0) : null;
  });
}

function parseBaseTimeSeconds(rawTc, clocks) {
  const text = String(rawTc || '').trim();
  const match = text.match(/^(\d+)(?:\+(\d+))?$/);
  if (match) {
    const base = Number(match[1]);
    if (Number.isFinite(base) && base >= 10) return base;
  }
  const firstValid = clocks.find((c) => Number.isFinite(c) && c >= 10);
  return Number.isFinite(firstValid) ? firstValid : null;
}

function fallbackDimensionScore(dimensionId, reviewedItems) {
  const moves = [];
  let openingMoves = 0;
  let openingErrors = 0;
  let totalBlunders = 0;
  let tacticalMoves = 0;
  let tacticalHits = 0;
  let winningGames = 0;
  let winningScore = 0;
  let clockGames = 0;
  let pressureMoves = 0;
  let pressureErrors = 0;
  let calmMoves = 0;
  let calmErrors = 0;
  let timeForfeits = 0;

  for (const item of reviewedItems) {
    const color = resolvePlayerColor(item);
    const records = Array.isArray(item?.review?.records) ? item.review.records : [];
    const own = records.filter((rec) => rec.color === color);
    if (!own.length) continue;

    const headers = item?.review?.headers || {};
    const outcome = outcomeForColor(headers.Result, color);
    const sign = color === 'w' ? 1 : -1;
    let reachedWinning = false;

    const clocks = parseClockValues(item?.review?.pgn || '');
    const baseTc = parseBaseTimeSeconds(headers.TimeControl, clocks);
    const hasClocks = Number.isFinite(baseTc) && baseTc >= 10 && clocks.length >= Math.min(records.length, 4) && clocks.some(Number.isFinite);
    if (hasClocks) clockGames += 1;

    if (outcome === 'loss' && /time|timeout|flag/i.test(String(headers.Termination || ''))) {
      timeForfeits += 1;
    }

    for (let i = 0; i < own.length; i += 1) {
      const rec = own[i];
      moves.push(rec);
      const type = rec?.classification?.type || '';
      const isErr = ERROR_TYPES.has(type);
      const ply = Number.isFinite(Number(rec.ply)) ? Number(rec.ply) : i * 2;

      if (ply < 20) {
        openingMoves += 1;
        if (isErr) openingErrors += 1;
      }
      if (type === 'blunder') totalBlunders += 1;

      const beforeCp = Number(rec?.classification?.beforeCp);
      const afterCp = Number(rec?.classification?.afterCp);
      if ((Number.isFinite(beforeCp) && beforeCp * sign >= 200) || (Number.isFinite(afterCp) && afterCp * sign >= 200)) {
        reachedWinning = true;
      }

      const critical = (Number.isFinite(beforeCp) && Math.abs(beforeCp) >= 220)
        || /[x+#]/.test(String(rec.san || ''))
        || ['brilliant', 'great', 'miss', 'blunder'].includes(type);
      const bestUci = rec?.classification?.bestMoveUci || rec?.engineBefore?.bestMoveUci || '';
      if (critical && rec.uci && bestUci) {
        tacticalMoves += 1;
        if (rec.uci === bestUci || ['best', 'brilliant', 'great', 'excellent'].includes(type)) {
          tacticalHits += 1;
        }
      }

      if (hasClocks && Number.isFinite(clocks[ply])) {
        const sec = clocks[ply];
        if (sec <= Math.min(60, baseTc * 0.2)) {
          pressureMoves += 1;
          if (isErr) pressureErrors += 1;
        } else {
          calmMoves += 1;
          if (isErr) calmErrors += 1;
        }
      }
    }

    if (reachedWinning && outcome) {
      winningGames += 1;
      winningScore += outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
    }
  }

  switch (dimensionId) {
    case 'opening': {
      if (!openingMoves) return null;
      const errPer100 = (openingErrors / openingMoves) * 100;
      const score = clamp(Math.round(96 - errPer100 * 3.4), 18, 98);
      return {
        score,
        moves: openingMoves,
        games: reviewedItems.length,
        detail: `${openingErrors} opening error${openingErrors === 1 ? '' : 's'} across ${openingMoves} opening moves (${errPer100.toFixed(1)} per 100).`
      };
    }
    case 'blunders': {
      if (!moves.length) return null;
      const per100 = (totalBlunders / moves.length) * 100;
      const score = clamp(Math.round(95 - per100 * 5.2), 15, 98);
      return {
        score,
        moves: moves.length,
        games: reviewedItems.length,
        detail: `${totalBlunders} blunder${totalBlunders === 1 ? '' : 's'} in ${moves.length} moves (${per100.toFixed(1)} per 100).`
      };
    }
    case 'tactics': {
      if (!tacticalMoves) return null;
      const share = tacticalHits / tacticalMoves;
      const score = clamp(Math.round(25 + share * 73), 18, 98);
      return {
        score,
        moves: tacticalMoves,
        games: reviewedItems.length,
        detail: `${tacticalHits} of ${tacticalMoves} tactical decisions found the strong line (${Math.round(share * 100)}%).`
      };
    }
    case 'conversion': {
      if (!winningGames) return null;
      const share = winningScore / winningGames;
      const score = clamp(Math.round(25 + share * 72), 20, 98);
      return {
        score,
        moves: winningGames,
        games: winningGames,
        detail: `Converted ${Math.round(share * 100)}% of ${winningGames} game${winningGames === 1 ? '' : 's'} where you reached a winning advantage.`
      };
    }
    case 'clock': {
      if (!clockGames) return null;
      if (pressureMoves >= 2 && calmMoves >= 2) {
        const gap = (pressureErrors / pressureMoves) - (calmErrors / calmMoves);
        const forfeitPenalty = (timeForfeits / clockGames) * 28;
        const score = clamp(Math.round(80 - gap * 170 - forfeitPenalty), 18, 96);
        return {
          score,
          moves: pressureMoves + calmMoves,
          games: clockGames,
          detail: `${Math.round((pressureErrors / pressureMoves) * 100)}% errors under time pressure vs ${Math.round((calmErrors / calmMoves) * 100)}% with time.`
        };
      }
      if (calmMoves >= 4) {
        const calmErrRate = calmErrors / calmMoves;
        const forfeitPenalty = (timeForfeits / clockGames) * 35;
        const score = clamp(Math.round(84 - calmErrRate * 65 - forfeitPenalty), 25, 94);
        return {
          score,
          moves: calmMoves + pressureMoves,
          games: clockGames,
          detail: `${pressureMoves === 0 ? 'Stayed out of time trouble' : `${pressureMoves} low-clock move${pressureMoves === 1 ? '' : 's'}`} across ${clockGames} timed game${clockGames === 1 ? '' : 's'}.`
        };
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Builds the Last 30 Games outcome strip with win-streak flame flags.
 */
export function buildLast30Strip(games = [], library = []) {
  const combined = [];
  const seen = new Set();

  const pushEntry = (entry) => {
    const key = entry.sourceKey || entry.key || entry.id || `${entry.title}-${entry.ts}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!entry.outcome) return;
    combined.push(entry);
  };

  for (const game of Array.isArray(games) ? games : []) {
    const outcome = ['win', 'draw', 'loss'].includes(game?.outcome)
      ? game.outcome
      : outcomeForColor(game?.result, resolvePlayerColor(game));
    pushEntry({
      key: game?.key,
      sourceKey: game?.sourceKey,
      title: game?.opponent ? `vs ${game.opponent}` : game?.title || 'Game',
      outcome,
      ts: gameTimestampMs(game) || 0,
      rating: (() => {
        const raw = game?.userRating ?? game?.youRating ?? playerEloFromHeaders(game?.headers, resolvePlayerColor(game));
        return Number.isFinite(Number(raw)) && Number(raw) >= 100 ? Math.round(Number(raw)) : null;
      })()
    });
  }

  for (const item of Array.isArray(library) ? library : []) {
    const color = resolvePlayerColor(item);
    const headers = item?.review?.headers || {};
    const outcome = outcomeForColor(headers.Result, color);
    pushEntry({
      id: item?.id,
      sourceKey: item?.sourceKey,
      title: item?.title || `${headers.White || 'White'} vs ${headers.Black || 'Black'}`,
      outcome,
      ts: gameTimestampMs(item) || 0,
      rating: playerEloFromHeaders(headers, color)
    });
  }

  // Chronological oldest -> newest for the 30-tile strip
  combined.sort((a, b) => a.ts - b.ts);
  const slice = combined.slice(-30);

  let runStart = -1;
  let bestStreak = 0;
  let currentWinStreak = 0;
  const items = slice.map((item) => ({ ...item, onStreak: false }));

  for (let i = 0; i <= items.length; i += 1) {
    if (i < items.length && items[i].outcome === 'win') {
      if (runStart === -1) runStart = i;
    } else {
      if (runStart !== -1) {
        const len = i - runStart;
        if (len > bestStreak) bestStreak = len;
        if (len >= 3) {
          for (let j = runStart; j < i; j += 1) items[j].onStreak = true;
        }
        runStart = -1;
      }
    }
  }

  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i].outcome === 'win') currentWinStreak += 1;
    else break;
  }

  const won = items.filter((item) => item.outcome === 'win').length;
  const drawn = items.filter((item) => item.outcome === 'draw').length;
  const lost = items.filter((item) => item.outcome === 'loss').length;

  return {
    items,
    total: items.length,
    won,
    drawn,
    lost,
    bestStreak,
    currentWinStreak
  };
}

/**
 * Builds an 84-day (12-week) calendar activity heatmap showing daily games played
 * and analyzed games.
 */
export function buildActivityHeatmap(games = [], library = [], now = new Date(), days = 84) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const byDay = new Map();

  const dayKeyFromMs = (ms) => {
    if (!Number.isFinite(ms) || ms <= 0) return null;
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };

  const reviewedKeys = new Set();
  for (const item of Array.isArray(library) ? library : []) {
    if (item?.sourceKey) reviewedKeys.add(item.sourceKey);
    const key = dayKeyFromMs(gameTimestampMs(item));
    if (!key) continue;
    const bucket = byDay.get(key) || { played: 0, reviewed: 0 };
    bucket.reviewed += 1;
    bucket.played += 1;
    byDay.set(key, bucket);
  }

  for (const game of Array.isArray(games) ? games : []) {
    if (game?.sourceKey && reviewedKeys.has(game.sourceKey)) continue;
    const key = dayKeyFromMs(gameTimestampMs(game));
    if (!key) continue;
    const bucket = byDay.get(key) || { played: 0, reviewed: 0 };
    bucket.played += 1;
    byDay.set(key, bucket);
  }

  const cells = [];
  let totalPlayed = 0;
  let totalReviewed = 0;

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dt = new Date(end.getTime() - offset * 86_400_000);
    const key = dayKeyFromMs(dt.getTime());
    const bucket = byDay.get(key) || { played: 0, reviewed: 0 };
    totalPlayed += bucket.played;
    totalReviewed += bucket.reviewed;
    const level = bucket.played === 0 ? 0 : bucket.played === 1 ? 1 : bucket.played <= 3 ? 2 : bucket.played <= 6 ? 3 : 4;
    cells.push({
      date: key,
      label: dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      month: dt.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }),
      dayOfWeek: dt.getUTCDay(),
      played: bucket.played,
      reviewed: bucket.reviewed,
      level,
      isToday: offset === 0
    });
  }

  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }

  return {
    cells,
    weeks,
    totalPlayed,
    totalReviewed
  };
}

function matePatternLabel(motifs) {
  if (motifs.smotheredMate) return 'Smothered mate';
  if (motifs.backRank?.kind === 'backRankMate') return 'Back-rank mate';
  if (motifs.arabianMate) return 'Arabian mate';
  if (motifs.hookMate) return 'Hook mate';
  if (motifs.queenSupportMate) return 'Queen mate';
  return null;
}

/**
 * Extracts real positions from analyzed/reviewed games into the 4 Tactics
 * Collection buckets (Brilliant, Tactics, Hanging, Mates) using our motif engine.
 */
export function buildTacticsCollection(library = []) {
  const buckets = {
    brilliant: [],
    tactics: [],
    hanging: [],
    mates: []
  };

  for (const item of Array.isArray(library) ? library : []) {
    if (
      buckets.brilliant.length >= 8
      && buckets.tactics.length >= 8
      && buckets.hanging.length >= 8
      && buckets.mates.length >= 8
    ) break;
    const records = Array.isArray(item?.review?.records) ? item.review.records : [];
    const playerColor = resolvePlayerColor(item);
    for (let index = 0; index < records.length; index += 1) {
      const needBrilliant = buckets.brilliant.length < 8;
      const needMates = buckets.mates.length < 8;
      const needHanging = buckets.hanging.length < 8;
      const needTactics = buckets.tactics.length < 8;
      if (!needBrilliant && !needMates && !needHanging && !needTactics) break;

      const rec = records[index];
      if (!rec?.prevFen || !rec?.fen) continue;
      const type = rec?.classification?.type || '';
      const sanStr = String(rec.san || '');
      const beforeCpAbs = Math.abs(Number(rec.classification?.beforeCp || 0));
      const afterCpAbs = Math.abs(Number(rec.classification?.afterCp || 0));
      const possibleMate = sanStr.includes('#') || beforeCpAbs >= 9000 || afterCpAbs >= 9000;
      const isBrilliantOrGreat = type === 'brilliant' || type === 'great';

      // Once tactics & hanging buckets are full, only inspect brilliant/great or mate candidates
      if (!needTactics && !needHanging && !isBrilliantOrGreat && !possibleMate) continue;

      const motifs = (needTactics || needHanging || possibleMate)
        ? cachedDetectMoveMotifs(rec, { records, index })
        : { themes: [] };

      const entry = {
        id: `${item.id || item.sourceKey || 'game'}-${index}`,
        gameId: item.id,
        gameTitle: item.title || 'Analyzed game',
        review: item.review,
        ply: index,
        moveNumber: rec.moveNumber || Math.floor(index / 2) + 1,
        color: rec.color || playerColor,
        san: sanStr,
        prevFen: rec.prevFen,
        fen: rec.fen,
        bestMoveUci: rec?.classification?.bestMoveUci || rec?.uci || '',
        classification: type,
        themes: motifs.themes || []
      };

      if (isBrilliantOrGreat && needBrilliant) {
        buckets.brilliant.push({
          ...entry,
          motifLabel: type === 'brilliant' ? 'Brilliant move' : 'Great move'
        });
      }

      if (needMates && possibleMate) {
        const namedMate = matePatternLabel(motifs);
        const missedMate = Boolean(motifs.mateBefore && motifs.mateBefore > 0 && !motifs.isCheckmate && (!motifs.mateAfter || motifs.mateAfter <= 0));
        const allowedMate = Boolean(motifs.mateAfter && motifs.mateAfter < 0 && (!motifs.mateBefore || motifs.mateBefore >= 0));
        const isMate = Boolean(motifs.isCheckmate || namedMate || /#/.test(sanStr) || missedMate || allowedMate);
        if (isMate) {
          buckets.mates.push({
            ...entry,
            motifLabel: namedMate || (missedMate ? 'Missed mate' : allowedMate ? 'Allowed mate' : 'Checkmate')
          });
        }
      }

      if (needHanging) {
        const isHanging = Boolean(
          motifs.hungMovedPiece || motifs.hungOtherPiece || motifs.missedFreePiece || motifs.wonFreePiece || motifs.trappedPiece
        );
        if (isHanging) {
          buckets.hanging.push({
            ...entry,
            motifLabel: motifs.trappedPiece
              ? 'Trapped piece'
              : motifs.hungMovedPiece || motifs.hungOtherPiece
                ? 'Hung piece'
                : motifs.missedFreePiece
                  ? `Missed ${motifs.missedFreePiece}`
                  : `Won ${motifs.wonFreePiece}`
          });
        }
      }

      if (needTactics) {
        const isTactic = Boolean(
          motifs.fork || motifs.pinOrSkewer || motifs.discovered || motifs.missedFork
          || motifs.missedPinOrSkewer || motifs.missedDiscovered || motifs.allowedFork
          || motifs.allowedPinOrSkewer || motifs.allowedDiscovered
          || motifs.capturingDefender || motifs.deflection || motifs.attraction
          || motifs.overloading || motifs.interference || motifs.xrayAttack
          || motifs.intermezzo || motifs.greekGift || motifs.missedRemovingDefender
        );
        if (isTactic) {
          const label = motifs.fork ? 'Fork'
            : motifs.pinOrSkewer ? (motifs.pinOrSkewer.kind === 'skewer' ? 'Skewer' : 'Pin')
              : motifs.discovered ? 'Discovered attack'
                : motifs.deflection ? 'Deflection'
                  : motifs.capturingDefender ? 'Removing defender'
                    : motifs.intermezzo ? 'Intermezzo'
                      : motifs.overloading ? 'Overloading'
                        : motifs.xrayAttack ? 'X-ray attack'
                          : motifs.missedFork ? 'Missed fork'
                            : motifs.missedPinOrSkewer ? 'Missed pin'
                              : motifs.missedDiscovered ? 'Missed discovery'
                                : motifs.missedRemovingDefender ? 'Missed tactic'
                                  : motifs.allowedFork ? 'Allowed fork'
                                    : 'Tactic';
          buckets.tactics.push({ ...entry, motifLabel: label });
        }
      }
    }
  }

  return buckets;
}

/**
 * Builds the complete Elo-based Chess DNA & player performance profile.
 * Automatically analyzes unreviewed PGN games alongside Stockfish reviews so
 * every stat is derived algorithmically from the player's actual games.
 */
export function buildDnaEloProfile({
  library = [],
  games = [],
  progress = {},
  accountSync = null,
  timeControl = 'all',
  rangeDays = 90,
  now = new Date(),
  preAnalyzedDataset = null,
  includeTacticsCollection = true
} = {}) {
  const dataset = preAnalyzedDataset || buildAnalyzedGameDataset({ library, games, accountSync });

  const filteredAnalyzed = filterDnaEntries(dataset.items, { timeControl, rangeDays, now });
  const filteredGames = filterDnaEntries(games, { timeControl, rangeDays, now });

  const primaryAccount = accountSync?.rows?.find((row) => row.primary) || accountSync?.rows?.[0] || null;
  const primaryId = primaryAccount?.id || accountSync?.primaryId || null;

  // Resolve the live account rating matching the active time-control filter
  const rawAccountRating = (() => {
    if (timeControl && timeControl !== 'all') {
      const perTc = primaryId && typeof accountSync?.accountRating === 'function'
        ? accountSync.accountRating(primaryId, timeControl)
        : primaryId
          ? accountSync?.cache?.[primaryId]?.ratings?.[timeControl]
          : null;
      return Number(perTc);
    }
    return Number(accountSync?.view?.rating);
  })();

  const ratingPoints = [];
  const seenRatingKeys = new Set();

  for (const game of filteredGames) {
    const rawRating = game?.userRating ?? game?.youRating ?? playerEloFromHeaders(game?.headers, resolvePlayerColor(game));
    const r = Number(rawRating);
    const ts = gameTimestampMs(game);
    const key = game?.sourceKey || game?.key || `${ts}:${r}`;
    if (Number.isFinite(r) && r >= 100 && ts && !seenRatingKeys.has(key)) {
      seenRatingKeys.add(key);
      ratingPoints.push({ date: ts, rating: Math.round(r) });
    }
  }
  for (const item of filteredAnalyzed) {
    const color = resolvePlayerColor(item);
    const r = playerEloFromHeaders(item?.review?.headers || {}, color);
    const ts = gameTimestampMs(item);
    const key = item?.sourceKey || `${ts}:${r}`;
    if (r !== null && ts && !seenRatingKeys.has(key)) {
      seenRatingKeys.add(key);
      ratingPoints.push({ date: ts, rating: r });
    }
  }
  ratingPoints.sort((a, b) => a.date - b.date);

  const totalGames = Math.max(filteredGames.length, filteredAnalyzed.length);
  const hasAnyGames = totalGames > 0;
  const isFilteredEmpty = Boolean(timeControl && timeControl !== 'all' && !hasAnyGames);
  const hasAccountRating = !isFilteredEmpty && Number.isFinite(rawAccountRating) && rawAccountRating >= 200;
  const hasRatingData = !isFilteredEmpty && (ratingPoints.length > 0 || hasAccountRating);

  const latestHeaderRating = ratingPoints.length ? ratingPoints[ratingPoints.length - 1].rating : null;
  const baselineElo = hasAccountRating
    ? Math.round(rawAccountRating)
    : latestHeaderRating
      ?? (Number.isFinite(Number(progress?.rating)) && Number(progress.rating) >= 200 && hasAnyGames
        ? Math.round(Number(progress.rating))
        : 1200);

  // Win rate across filtered games + analyzed reviews
  const last30 = buildLast30Strip(filteredGames, filteredAnalyzed);
  const totalWithResult = last30.won + last30.drawn + last30.lost;
  const winRate = totalWithResult > 0 ? Math.round((last30.won / totalWithResult) * 100) : null;

  // Real average accuracy across all analyzed games (Stockfish + algorithmic)
  const accuracies = [];
  let oppRatingSum = 0;
  let oppScoreSum = 0;
  let oppRatingCount = 0;

  for (const item of filteredAnalyzed) {
    const color = resolvePlayerColor(item);
    const acc = Number(item?.review?.summaries?.[color]?.accuracy);
    if (Number.isFinite(acc)) accuracies.push(acc);
    const oppElo = opponentEloFromHeaders(item?.review?.headers || {}, color);
    const outcome = outcomeForColor(item?.review?.headers?.Result, color);
    if (oppElo !== null && outcome) {
      oppRatingSum += oppElo;
      oppScoreSum += outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
      oppRatingCount += 1;
    }
  }
  const averageAccuracy = accuracies.length
    ? Number((accuracies.reduce((sum, val) => sum + val, 0) / accuracies.length).toFixed(1))
    : null;

  // Base DNA report (strict evidence + date-ordered trends)
  const rawDna = buildDnaReport(filteredAnalyzed);

  // Enrich each dimension with Elo rating + Elo trend delta
  const byId = new Map();
  for (const dim of rawDna.dimensions) {
    const fallback = dim.score === null ? fallbackDimensionScore(dim.id, filteredAnalyzed) : null;
    const effectiveScore = dim.score !== null ? dim.score : (fallback?.score ?? null);
    const elo = effectiveScore !== null ? scoreToElo(effectiveScore, baselineElo) : null;
    const eloDelta = dim.trend?.comparable && Number.isFinite(dim.trend.delta)
      ? Math.round(dim.trend.delta * 6.5)
      : null;
    const effectiveBand = dim.score !== null
      ? dim.band
      : (effectiveScore !== null
        ? (effectiveScore >= 72 ? 'strength' : effectiveScore >= 52 ? 'steady' : 'watch')
        : dim.band);

    byId.set(dim.id, {
      ...dim,
      band: effectiveBand,
      displayLabel: DNA_DIMENSION_LABELS[dim.id] || dim.label,
      score: effectiveScore,
      elo,
      eloDelta,
      relativeToBaseline: elo !== null ? elo - baselineElo : null,
      detail: dim.score !== null ? dim.detail : (fallback?.detail || dim.detail),
      sample: dim.score !== null ? dim.sample : {
        games: fallback?.games ?? dim.sample.games,
        moves: fallback?.moves ?? dim.sample.moves
      },
      estimatedFromSmallSample: dim.score === null && fallback !== null
    });
  }

  const pillars = DNA_PILLAR_ORDER.map((id) => byId.get(id)).filter(Boolean);
  const weakestFirst = [...pillars].sort((a, b) => {
    if (a.elo === null && b.elo === null) return 0;
    if (a.elo === null) return 1;
    if (b.elo === null) return -1;
    return a.elo - b.elo;
  });

  // Compute real Estimated Elo from scored pillars blended with opponent performance rating
  const scoredElos = pillars.map((p) => p.elo).filter((v) => Number.isFinite(v));
  const performanceElo = oppRatingCount >= 2
    ? clamp(roundTo5((oppRatingSum / oppRatingCount) + 400 * (2 * (oppScoreSum / oppRatingCount) - 1)), 400, 2900)
    : null;

  let estimatedElo = null;
  if (scoredElos.length) {
    const pillarAvg = scoredElos.reduce((sum, v) => sum + v, 0) / scoredElos.length;
    estimatedElo = performanceElo !== null
      ? roundTo5(pillarAvg * 0.8 + performanceElo * 0.2)
      : roundTo5(pillarAvg);
  } else if (averageAccuracy !== null) {
    estimatedElo = scoreToElo(averageAccuracy, baselineElo);
  } else if (hasRatingData) {
    estimatedElo = baselineElo;
  }

  const ratingStart = ratingPoints.length ? ratingPoints[0].rating : (hasAccountRating ? baselineElo : null);
  const ratingNow = ratingPoints.length ? ratingPoints[ratingPoints.length - 1].rating : (hasAccountRating ? baselineElo : null);
  const ratingHighest = ratingPoints.length ? Math.max(...ratingPoints.map((p) => p.rating)) : (hasAccountRating ? baselineElo : null);
  const ratingLowest = ratingPoints.length ? Math.min(...ratingPoints.map((p) => p.rating)) : (hasAccountRating ? baselineElo : null);
  const ratingDelta = ratingPoints.length >= 2 ? ratingNow - ratingStart : 0;

  const activity = buildActivityHeatmap(filteredGames, filteredAnalyzed, now, 84);
  const tacticsCollection = includeTacticsCollection
    ? buildTacticsCollection(filteredAnalyzed)
    : { brilliant: [], tactics: [], hanging: [], mates: [] };

  const playerName = primaryAccount?.username
    || filteredAnalyzed[0]?.username
    || filteredGames[0]?.accountLabel
    || 'Your Profile';

  const stockfishInFilter = filteredAnalyzed.filter((item) => item.analysisSource !== 'algorithmic').length;
  const algorithmicInFilter = filteredAnalyzed.filter((item) => item.analysisSource === 'algorithmic').length;

  return {
    playerName,
    providerLabel: primaryAccount?.providerLabel || (rawDna.sources[0] || 'Local'),
    timeControl,
    rangeDays,
    hasAnyGames,
    totalGames,
    reviewedGames: filteredAnalyzed.length,
    stockfishGames: stockfishInFilter,
    algorithmicGames: algorithmicInFilter,
    identifiedGames: rawDna.identifiedGames,
    baselineElo,
    estimatedElo,
    topPercent: ratingNow !== null ? topPercentForElo(ratingNow) : (estimatedElo !== null ? topPercentForElo(estimatedElo) : null),
    winRate,
    averageAccuracy,
    rating: {
      now: ratingNow,
      highest: ratingHighest,
      lowest: ratingLowest,
      delta: ratingDelta,
      points: ratingPoints
    },
    last30,
    pillars,
    weakestFirst,
    activity,
    tacticsCollection,
    commonControl: rawDna.commonControl,
    analyzedItems: filteredAnalyzed
  };
}
