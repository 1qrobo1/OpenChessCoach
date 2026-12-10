// Deep-dive Chess DNA Elo report builders for all five pillars:
// Openings, Blunders, Tactics, Conversion, and Clock.
// Pure, deterministic computation over reviewed games (library), game records,
// and the player's Elo profile.

import { Chess } from 'chess.js';
import { parseClockComments } from '../utils/chess.js';
import { scoreToElo } from './dna-elo.js';
import { cachedDetectMoveMotifs, deriveRecordAccuracy } from './dna-game-analyzer.js';

const ERROR_TYPES = new Set(['inaccuracy', 'mistake', 'blunder', 'miss']);
const GOOD_TYPES = new Set(['brilliant', 'great', 'best', 'excellent', 'good', 'only-move', 'book']);
const PIECE_NAMES = Object.freeze({ q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight', p: 'Pawn', k: 'King' });
const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 });

const KNOWN_OPENING_PREFIXES = [
  ['Sicilian Defense', ['e4', 'c5']],
  ['French Defense', ['e4', 'e6']],
  ['Caro-Kann Defense', ['e4', 'c6']],
  ['Scandinavian Defense', ['e4', 'd5']],
  ['Italian Game', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']],
  ['Ruy Lopez', ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']],
  ['Scotch Game', ['e4', 'e5', 'Nf3', 'Nc6', 'd4']],
  ['Vienna Game', ['e4', 'e5', 'Nc3']],
  ["King's Pawn Game", ['e4', 'e5']],
  ['London System', ['d4', 'd5', 'Bf4']],
  ['London System', ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4']],
  ["Queen's Gambit", ['d4', 'd5', 'c4']],
  ["King's Indian Defense", ['d4', 'Nf6', 'c4', 'g6']],
  ['Indian Game', ['d4', 'Nf6']],
  ["Queen's Pawn Opening", ['d4', 'd5']],
  ["Queen's Pawn Opening", ['d4']],
  ['English Opening', ['c4']],
  ['Réti Opening', ['Nf3']]
];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round1(value) {
  return Number.isFinite(value) ? Number(value.toFixed(1)) : 0;
}

function round2(value) {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : 0;
}

function normalizeSan(san) {
  return String(san || '').replace(/[+#?!]+/g, '').trim();
}

export function peerBracketForElo(baselineElo = 1200) {
  const elo = Number.isFinite(Number(baselineElo)) ? Number(baselineElo) : 1200;
  const low = Math.max(400, Math.min(2600, Math.floor(elo / 200) * 200));
  const high = low + 200;
  const tier = clamp((elo - 600) / 1800, 0, 1);
  return {
    label: `${low}-${high}`,
    low,
    high,
    tier
  };
}

function parseHeaderDateMs(raw) {
  const value = String(raw || '').trim();
  const match = value.match(/^(\d{4})[.\-/](\d{2})[.\-/](\d{2})/);
  if (!match || match[1] === '????') return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? ms : null;
}

function itemTimestamp(item) {
  const explicit = Number(item?.playedAt || item?.endTime || item?.createdAt || item?.id);
  if (Number.isFinite(explicit) && explicit > 1e11) return explicit;
  if (Number.isFinite(explicit) && explicit > 1e8 && explicit < 1e11) return explicit * 1000;
  const headers = item?.review?.headers || item?.headers || {};
  return parseHeaderDateMs(headers.UTCDate || headers.Date) || 0;
}

function shortDate(item) {
  const ts = itemTimestamp(item);
  if (!ts) return '';
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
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

function opponentName(item, color) {
  const headers = item?.review?.headers || item?.headers || {};
  const opp = color === 'w' ? headers.Black : headers.White;
  return opp || item?.opponent || 'Opponent';
}

function playerEloForItem(item, color, fallback) {
  const headers = item?.review?.headers || item?.headers || {};
  const raw = color === 'w' ? headers.WhiteElo : headers.BlackElo;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 100 && num <= 3500 ? Math.round(num) : fallback;
}

function totalNonPawnMaterial(fen) {
  if (!fen) return 62;
  const placement = String(fen).split(' ')[0] || '';
  let sum = 0;
  for (const ch of placement) {
    const lower = ch.toLowerCase();
    if (lower === 'q') sum += 9;
    else if (lower === 'r') sum += 5;
    else if (lower === 'b' || lower === 'n') sum += 3;
  }
  return sum;
}

function phaseForRecord(rec, plyIndex) {
  const moveNum = Number(rec?.moveNumber) || Math.floor(plyIndex / 2) + 1;
  const mat = totalNonPawnMaterial(rec?.prevFen || rec?.fen);
  if (moveNum <= 10) return 'opening';
  if (mat <= 22 || moveNum >= 32) return 'endgame';
  return 'middlegame';
}

function detectOpening(item) {
  const headers = item?.review?.headers || item?.headers || {};
  const records = Array.isArray(item?.review?.records) ? item.review.records : [];
  const playedSans = records.slice(0, 10).map((rec) => normalizeSan(rec.san));
  const lineParts = [];
  for (let i = 0; i < Math.min(6, records.length); i += 1) {
    const rec = records[i];
    if (i % 2 === 0) lineParts.push(`${Math.floor(i / 2) + 1}. ${rec.san}`);
    else lineParts.push(rec.san);
  }
  const line = lineParts.join(' ');

  let name = String(headers.Opening || '').trim();
  if (!name && headers.ECOUrl) {
    const slug = String(headers.ECOUrl).replace(/^.*\/openings\//i, '').replace(/[?#].*$/, '');
    const withoutMoves = slug
      .replace(/(?:\.{2,}|-)\d+(?:\.{1,3}|\s).*$/, '')
      .replace(/-\d+-[A-Za-z].*$/, '')
      .replace(/\.+$/, '');
    name = withoutMoves.replace(/[-_]+/g, ' ').replace(/\.{2,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 42);
  }
  if (!name) {
    let bestMatch = null;
    for (const [label, seq] of KNOWN_OPENING_PREFIXES) {
      if (seq.length <= playedSans.length && seq.every((mv, idx) => playedSans[idx] === mv)) {
        if (!bestMatch || seq.length > bestMatch.len) bestMatch = { label, len: seq.length };
      }
    }
    name = bestMatch?.label || (playedSans[0] ? `${playedSans[0]} Opening` : 'Unclassified Opening');
  }
  // Clean overly specific variation suffixes after colon if long
  if (name.length > 34 && name.includes(':')) name = name.split(':')[0].trim();
  return { name, line: line || '1. e4' };
}

function uciToSan(fen, uci) {
  if (!fen || !uci || uci.length < 4) return '';
  try {
    const chess = new Chess(fen);
    const mv = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci.length >= 5 ? { promotion: uci[4] } : {})
    });
    return mv?.san || '';
  } catch (_error) {
    return '';
  }
}

function fenPieceAt(fen, sq) {
  if (!fen || !sq || sq.length < 2) return null;
  const targetCol = sq.charCodeAt(0) - 97;
  const targetRow = 8 - (sq.charCodeAt(1) - 48);
  if (targetRow < 0 || targetRow > 7 || targetCol < 0 || targetCol > 7) return null;
  const placement = String(fen).split(' ')[0] || '';
  let row = 0;
  let col = 0;
  for (let i = 0; i < placement.length; i += 1) {
    const ch = placement[i];
    if (ch === '/') {
      row += 1;
      col = 0;
      if (row > targetRow) return null;
      continue;
    }
    if (row !== targetRow) continue;
    const code = ch.charCodeAt(0);
    if (code >= 49 && code <= 56) {
      col += code - 48;
    } else {
      if (col === targetCol) return ch.toLowerCase();
      col += 1;
    }
    if (col > targetCol) return null;
  }
  return null;
}

function movedPieceType(fen, uci) {
  if (!fen || !uci || uci.length < 4) return null;
  return fenPieceAt(fen, uci.slice(0, 2));
}

function capturedPieceType(fen, uci) {
  if (!fen || !uci || uci.length < 4) return null;
  return fenPieceAt(fen, uci.slice(2, 4));
}

function parseClockSecondsList(pgn) {
  return parseClockComments(pgn || '').map((clk) => {
    const parts = String(clk || '').trim().split(':').map(Number);
    if (!parts.length || !parts.every(Number.isFinite)) return null;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  });
}

function parseTimeControlSeconds(raw, clocks = []) {
  const text = String(raw || '').trim();
  const match = text.match(/(\d+)(?:\+(\d+))?/);
  if (match) {
    let base = Number(match[1]);
    const inc = Number(match[2] || 0);
    if (/min/i.test(text) && base <= 60) base *= 60;
    if (Number.isFinite(base) && base >= 10) return { base, inc: Number.isFinite(inc) ? inc : 0 };
  }
  const firstValid = Array.isArray(clocks) ? clocks.find((c) => Number.isFinite(c) && c >= 10) : null;
  return { base: Number.isFinite(firstValid) ? firstValid : null, inc: 0 };
}

function buildTrendSeries(sortedItems, baselineElo, pillarElo, computeGameScore) {
  if (!sortedItems.length) return [];
  const points = [];
  const rolling = [];
  for (let i = 0; i < sortedItems.length; i += 1) {
    const item = sortedItems[i];
    const color = resolvePlayerColor(item);
    const rElo = playerEloForItem(item, color, baselineElo);
    const score = computeGameScore(item, color);
    if (!Number.isFinite(score)) continue;
    rolling.push(score);
    const windowSlice = rolling.slice(-5);
    const windowAvg = windowSlice.reduce((sum, v) => sum + v, 0) / windowSlice.length;
    const mElo = scoreToElo(windowAvg, rElo);
    if (!Number.isFinite(mElo)) continue;
    points.push({
      index: i,
      label: shortDate(item) || `G${i + 1}`,
      metricElo: mElo,
      ratingElo: rElo
    });
  }
  if (points.length >= 2 && Number.isFinite(pillarElo)) {
    points[points.length - 1] = { ...points[points.length - 1], metricElo: pillarElo };
  }
  return points;
}

function splitHalfDelta(values, formatter = Math.round) {
  if (values.length < 4) return 0;
  const mid = Math.floor(values.length / 2);
  const early = values.slice(0, mid);
  const recent = values.slice(mid);
  const avg = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  return formatter(avg(recent) - avg(early));
}

// ---------------------------------------------------------------------------
// 1. OPENINGS ELO REPORT
// ---------------------------------------------------------------------------
export function buildOpeningsReport(library = [], profile = null) {
  const baselineElo = profile?.baselineElo || 1200;
  const peer = peerBracketForElo(baselineElo);
  const pillar = profile?.pillars?.find((p) => p.id === 'opening') || null;
  const sorted = [...(Array.isArray(library) ? library : [])]
    .filter((item) => Array.isArray(item?.review?.records) && item.review.records.length > 0)
    .sort((a, b) => itemTimestamp(a) - itemTimestamp(b));

  const openingAccs = [];
  const firstMistakeMoves = [];
  const bookDepths = [];
  const exitBuckets = { better: 0, equal: 0, worse: 0 };
  const exitHistory = [];
  const bySide = { w: new Map(), b: new Map() };

  const midSortedIdx = Math.floor(sorted.length / 2);

  sorted.forEach((item, gameIdx) => {
    const color = resolvePlayerColor(item);
    const sign = color === 'w' ? 1 : -1;
    const records = item.review.records;
    const ownOpening = records.filter((rec, idx) => rec.color === color && idx < 20);
    if (!ownOpening.length) return;

    const moveAccs = ownOpening.map((r) => deriveRecordAccuracy(r)).filter(Number.isFinite);
    const acc = moveAccs.length ? moveAccs.reduce((s, v) => s + v, 0) / moveAccs.length : null;
    if (acc !== null) openingAccs.push(acc);

    let bookMoves = 0;
    let firstMistake = null;
    for (const rec of ownOpening) {
      const type = rec.classification?.type || '';
      if (type === 'book' && firstMistake === null) bookMoves += 1;
      if (firstMistake === null && ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(type)) {
        firstMistake = Number(rec.moveNumber) || Math.floor(Number(rec.ply || 0) / 2) + 1;
      }
    }
    const bookDepth = Math.max(bookMoves, ownOpening.filter((r) => r.classification?.type === 'book').length);
    bookDepths.push(bookDepth);
    if (firstMistake !== null) firstMistakeMoves.push(firstMistake);

    const exitRec = records[Math.min(records.length - 1, 19)];
    const exitCp = Number(exitRec?.classification?.afterCp ?? exitRec?.classification?.beforeCp ?? 0) * sign;
    const exitState = exitCp >= 80 ? 'better' : exitCp <= -80 ? 'worse' : 'equal';
    exitBuckets[exitState] += 1;
    exitHistory.push(exitState);

    const info = detectOpening(item);
    const outcome = outcomeForColor(item.review.headers?.Result, color);
    const sideMap = bySide[color];
    const row = sideMap.get(info.name) || {
      name: info.name,
      line: info.line,
      color,
      games: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      accSum: 0,
      accCount: 0,
      exitCpSum: 0,
      bookSum: 0,
      earlyGames: 0,
      recentGames: 0,
      accHistory: [],
      bookHistory: []
    };
    row.games += 1;
    if (sorted.length >= 4) {
      if (gameIdx < midSortedIdx) row.earlyGames += 1;
      else row.recentGames += 1;
    }
    if (outcome === 'win') row.won += 1;
    else if (outcome === 'draw') row.drawn += 1;
    else if (outcome === 'loss') row.lost += 1;
    if (acc !== null) {
      row.accSum += acc;
      row.accCount += 1;
      row.accHistory.push(acc);
    }
    row.exitCpSum += clamp(exitCp, -1200, 1200);
    row.bookSum += bookDepth;
    row.bookHistory.push(bookDepth);
    sideMap.set(info.name, row);
  });

  const totalExit = exitBuckets.better + exitBuckets.equal + exitBuckets.worse;
  const peerOpeningAcc = Math.round(74 + peer.tier * 16);
  const peerFirstMistake = round1(6.5 + peer.tier * 6.5);
  const peerBookDepth = round1(3.0 + peer.tier * 4.0);

  const finalizeSide = (sideMap) => [...sideMap.values()]
    .map((row) => {
      const total = Math.max(1, row.won + row.drawn + row.lost);
      const gamesDelta = sorted.length >= 4 ? (row.recentGames - row.earlyGames) : null;
      return {
        name: row.name,
        line: row.line,
        color: row.color,
        games: row.games,
        won: row.won,
        drawn: row.drawn,
        lost: row.lost,
        winPct: Math.round((row.won / total) * 100),
        drawPct: Math.round((row.drawn / total) * 100),
        lossPct: Math.round((row.lost / total) * 100),
        accuracy: row.accCount ? round1(row.accSum / row.accCount) : 0,
        exitEval: round1((row.exitCpSum / row.games) / 100),
        bookDepth: round1(row.bookSum / row.games),
        peerBookDepth,
        gamesDelta
      };
    })
    .sort((a, b) => b.games - a.games || b.winPct - a.winPct);

  const whiteOpenings = finalizeSide(bySide.w);
  const blackOpenings = finalizeSide(bySide.b);
  const allOpenings = [...whiteOpenings, ...blackOpenings].sort((a, b) => (b.games * (b.winPct + 20)) - (a.games * (a.winPct + 20)));
  const topWeapon = allOpenings[0] || null;
  const totalGames = Math.max(1, sorted.length);
  const overallOpeningAcc = openingAccs.length ? openingAccs.reduce((s, v) => s + v, 0) / openingAccs.length : null;
  const weapon = topWeapon ? {
    ...topWeapon,
    sharePct: Math.round((topWeapon.games / totalGames) * 100),
    gamesDelta: topWeapon.gamesDelta,
    accuracyDelta: overallOpeningAcc !== null ? round1(topWeapon.accuracy - overallOpeningAcc) : null,
    bookDepthDelta: round1(topWeapon.bookDepth - peerBookDepth)
  } : null;

  const trendPoints = buildTrendSeries(sorted, baselineElo, pillar?.elo ?? null, (item, color) => {
    const own = item.review.records.filter((r, i) => r.color === color && i < 20);
    if (!own.length) return null;
    const errs = own.filter((r) => ERROR_TYPES.has(r.classification?.type)).length;
    return clamp(95 - (errs / own.length) * 100 * 3.2, 20, 96);
  });

  const earlyExits = exitHistory.slice(0, Math.floor(exitHistory.length / 2));
  const recentExits = exitHistory.slice(Math.floor(exitHistory.length / 2));
  const pctOf = (arr, key) => (arr.length ? Math.round((arr.filter((x) => x === key).length / arr.length) * 100) : 0);

  return {
    id: 'opening',
    title: 'Openings',
    elo: sorted.length ? (pillar?.elo ?? baselineElo) : null,
    delta: pillar?.eloDelta ?? 0,
    peerBracket: peer.label,
    gamesCount: sorted.length,
    trendPoints,
    heroMetrics: [
      {
        label: 'Opening accuracy',
        value: overallOpeningAcc !== null ? `${round1(overallOpeningAcc)}%` : '—',
        pct: overallOpeningAcc !== null ? clamp(overallOpeningAcc, 0, 100) : 0,
        peerPct: peerOpeningAcc,
        delta: splitHalfDelta(openingAccs, round1),
        deltaUnit: '%'
      },
      {
        label: 'First mistake at move',
        value: firstMistakeMoves.length
          ? `Move ${round1(firstMistakeMoves.reduce((s, v) => s + v, 0) / firstMistakeMoves.length)}`
          : (sorted.length > 0 ? 'None (clean)' : '—'),
        pct: firstMistakeMoves.length
          ? clamp((firstMistakeMoves.reduce((s, v) => s + v, 0) / firstMistakeMoves.length / 16) * 100, 10, 100)
          : (sorted.length > 0 ? 100 : 0),
        peerPct: clamp((peerFirstMistake / 16) * 100, 15, 95),
        delta: splitHalfDelta(firstMistakeMoves, round1),
        deltaUnit: ''
      },
      {
        label: 'Book depth',
        value: bookDepths.length ? `${round1(bookDepths.reduce((s, v) => s + v, 0) / bookDepths.length)} moves` : '—',
        pct: bookDepths.length ? clamp((bookDepths.reduce((s, v) => s + v, 0) / bookDepths.length / 10) * 100, 5, 100) : 0,
        peerPct: clamp((peerBookDepth / 10) * 100, 15, 90),
        delta: splitHalfDelta(bookDepths, round1),
        deltaUnit: ''
      }
    ],
    exitStatus: {
      total: totalExit,
      betterPct: totalExit ? Math.round((exitBuckets.better / totalExit) * 100) : 0,
      equalPct: totalExit ? Math.round((exitBuckets.equal / totalExit) * 100) : 0,
      worsePct: totalExit ? Math.round((exitBuckets.worse / totalExit) * 100) : 0,
      betterGames: exitBuckets.better,
      equalGames: exitBuckets.equal,
      worseGames: exitBuckets.worse,
      deltaBetter: exitHistory.length >= 4 ? pctOf(recentExits, 'better') - pctOf(earlyExits, 'better') : 0
    },
    whiteOpenings: whiteOpenings.slice(0, 6),
    blackOpenings: blackOpenings.slice(0, 6),
    weapon
  };
}

// ---------------------------------------------------------------------------
// 2. BLUNDERS ELO REPORT
// ---------------------------------------------------------------------------
export function buildBlundersReport(library = [], profile = null) {
  const baselineElo = profile?.baselineElo || 1200;
  const peer = peerBracketForElo(baselineElo);
  const pillar = profile?.pillars?.find((p) => p.id === 'blunders') || null;
  const sorted = [...(Array.isArray(library) ? library : [])]
    .filter((item) => Array.isArray(item?.review?.records) && item.review.records.length > 0)
    .sort((a, b) => itemTimestamp(a) - itemTimestamp(b));

  let totalBlunders = 0;
  let totalBigMistakes = 0;
  let totalHungPieces = 0;
  const causes = {
    hungPiece: 0,
    oneMoveTactic: 0,
    missedMate: 0,
    endgame: 0,
    other: 0
  };
  const phases = { opening: 0, middlegame: 0, endgame: 0 };
  const earlyPhases = { opening: 0, middlegame: 0, endgame: 0 };
  const recentPhases = { opening: 0, middlegame: 0, endgame: 0 };
  const gameTiles = [];
  const worstMoves = [];
  const midIdx = Math.floor(sorted.length / 2);

  sorted.forEach((item, gameIdx) => {
    const color = resolvePlayerColor(item);
    const sign = color === 'w' ? 1 : -1;
    const records = item.review.records;
    const outcome = outcomeForColor(item.review.headers?.Result, color);
    let gameBlunders = 0;
    let gameMistakes = 0;
    let gameThrown = false;

    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (rec.color !== color) continue;
      const type = rec.classification?.type || '';
      const isBlunder = type === 'blunder';
      const isBigMistake = type === 'blunder' || type === 'miss' || type === 'mistake';
      if (isMistakeOrWorse(type)) {
        if (type === 'mistake') gameMistakes += 1;
        if (isBlunder || type === 'miss') {
          gameBlunders += 1;
          totalBlunders += 1;
        }
        if (isBigMistake) totalBigMistakes += 1;

        const beforeCp = Number(rec.classification?.beforeCp ?? 0) * sign;
        const afterCp = Number(rec.classification?.afterCp ?? 0) * sign;
        const winDrop = Math.round(Number(rec.classification?.winDrop ?? (Number(rec.classification?.loss || 0) * 100)));
        if (isBlunder && beforeCp >= 180 && afterCp <= -120) gameThrown = true;

        const motifs = cachedDetectMoveMotifs(rec, { records, index: i });
        const phase = phaseForRecord(rec, i);

        if (isBlunder || type === 'miss' || winDrop >= 18) {
          phases[phase] += 1;
          if (sorted.length >= 4) {
            (gameIdx < midIdx ? earlyPhases : recentPhases)[phase] += 1;
          }

          const missedMate = Boolean(motifs.mateBefore && motifs.mateBefore > 0 && !motifs.isCheckmate && (!motifs.mateAfter || motifs.mateAfter <= 0));
          const allowedMate = Boolean(motifs.mateAfter && motifs.mateAfter < 0 && (!motifs.mateBefore || motifs.mateBefore >= 0));
          if (motifs.hungMovedPiece || motifs.hungOtherPiece || motifs.missedFreePiece) {
            causes.hungPiece += 1;
            totalHungPieces += 1;
          } else if (allowedMate || missedMate) {
            causes.missedMate += 1;
          } else if (
            motifs.allowedFork || motifs.allowedPinOrSkewer || motifs.allowedDiscovered
            || motifs.missedFork || motifs.missedPinOrSkewer || motifs.missedDiscovered
            || motifs.missedRemovingDefender
          ) {
            causes.oneMoveTactic += 1;
          } else if (phase === 'endgame') {
            causes.endgame += 1;
          } else {
            causes.other += 1;
          }

          if (rec.prevFen && rec.uci) {
            worstMoves.push({
              id: `${item.id || gameIdx}-${i}`,
              prevFen: rec.prevFen,
              playedUci: rec.uci,
              bestMoveUci: rec.classification?.bestMoveUci || '',
              san: rec.san || '',
              moveNumber: rec.moveNumber || Math.floor(i / 2) + 1,
              color,
              winDrop: Math.max(1, winDrop),
              outcome: outcome || 'draw',
              opponent: opponentName(item, color),
              date: shortDate(item),
              review: item.review
            });
          }
        }
      }
    }

    const status = gameThrown
      ? 'thrown'
      : gameBlunders > 0
        ? 'blunder'
        : gameMistakes > 0
          ? 'clean'
          : 'spotless';
    gameTiles.push({
      id: item.id || `g-${gameIdx}`,
      status,
      title: item.title || `vs ${opponentName(item, color)}`,
      blunders: gameBlunders
    });
  });

  const gamesCount = Math.max(1, sorted.length);
  const blundersPerGame = round2(totalBlunders / gamesCount);
  const bigMistakesPerGame = round2(totalBigMistakes / gamesCount);
  const hungPiecesPerGame = round2(totalHungPieces / gamesCount);
  const peerBigMistakes = round2(3.4 - peer.tier * 2.1);
  const peerHungPieces = round2(1.4 - peer.tier * 1.0);
  const peerBlunders = round2(1.9 - peer.tier * 1.2);

  const tileCount = Math.max(1, gameTiles.length);
  const breakdown = {
    spotlessPct: gameTiles.length ? Math.round((gameTiles.filter((t) => t.status === 'spotless').length / tileCount) * 100) : 0,
    cleanPct: gameTiles.length ? Math.round((gameTiles.filter((t) => t.status === 'clean').length / tileCount) * 100) : 0,
    blunderPct: gameTiles.length ? Math.round((gameTiles.filter((t) => t.status === 'blunder').length / tileCount) * 100) : 0,
    thrownPct: gameTiles.length ? Math.round((gameTiles.filter((t) => t.status === 'thrown').length / tileCount) * 100) : 0
  };

  const causeTotal = Math.max(1, Object.values(causes).reduce((s, v) => s + v, 0));
  const phaseTotal = Math.max(1, phases.opening + phases.middlegame + phases.endgame);
  const earlyTotal = Math.max(1, earlyPhases.opening + earlyPhases.middlegame + earlyPhases.endgame);
  const recentTotal = Math.max(1, recentPhases.opening + recentPhases.middlegame + recentPhases.endgame);

  const trendPoints = buildTrendSeries(sorted, baselineElo, pillar?.elo ?? null, (item, color) => {
    const own = item.review.records.filter((r) => r.color === color);
    if (!own.length) return null;
    const bl = own.filter((r) => r.classification?.type === 'blunder').length;
    return clamp(94 - (bl / own.length) * 100 * 5.2, 18, 96);
  });

  worstMoves.sort((a, b) => b.winDrop - a.winDrop);

  return {
    id: 'blunders',
    title: 'Blunders',
    elo: sorted.length ? (pillar?.elo ?? baselineElo) : null,
    delta: pillar?.eloDelta ?? 0,
    peerBracket: peer.label,
    gamesCount: sorted.length,
    trendPoints,
    heroMetrics: [
      {
        label: 'Big mistakes a game',
        value: sorted.length ? `${bigMistakesPerGame.toFixed(1)}` : '—',
        pct: sorted.length ? clamp((bigMistakesPerGame / 5) * 100, 4, 100) : 0,
        peerPct: clamp((peerBigMistakes / 5) * 100, 10, 90),
        lowerIsBetter: true
      },
      {
        label: 'Hung pieces a game',
        value: sorted.length ? `${hungPiecesPerGame.toFixed(1)}` : '—',
        pct: sorted.length ? clamp((hungPiecesPerGame / 2.5) * 100, 4, 100) : 0,
        peerPct: clamp((peerHungPieces / 2.5) * 100, 10, 90),
        lowerIsBetter: true
      }
    ],
    blundersPerGame,
    peerBlunders,
    gameTiles: gameTiles.slice(-30),
    breakdown,
    causes: [
      { id: 'hungPiece', label: 'Hung or missed a piece', count: causes.hungPiece, pct: Math.round((causes.hungPiece / causeTotal) * 100) },
      { id: 'oneMoveTactic', label: 'Missed or allowed a one-move tactic', count: causes.oneMoveTactic, pct: Math.round((causes.oneMoveTactic / causeTotal) * 100) },
      { id: 'missedMate', label: 'Missed or allowed a mate', count: causes.missedMate, pct: Math.round((causes.missedMate / causeTotal) * 100) },
      { id: 'endgame', label: 'Misplayed the endgame', count: causes.endgame, pct: Math.round((causes.endgame / causeTotal) * 100) },
      { id: 'other', label: 'Something else', count: causes.other, pct: Math.round((causes.other / causeTotal) * 100) }
    ],
    phases: [
      {
        id: 'opening',
        label: 'Opening',
        pct: sorted.length ? Math.round((phases.opening / phaseTotal) * 100) : 0,
        delta: sorted.length >= 4 ? Math.round((recentPhases.opening / recentTotal) * 100 - (earlyPhases.opening / earlyTotal) * 100) : 0
      },
      {
        id: 'middlegame',
        label: 'Middlegame',
        pct: sorted.length ? Math.round((phases.middlegame / phaseTotal) * 100) : 0,
        delta: sorted.length >= 4 ? Math.round((recentPhases.middlegame / recentTotal) * 100 - (earlyPhases.middlegame / earlyTotal) * 100) : 0
      },
      {
        id: 'endgame',
        label: 'Endgame',
        pct: sorted.length ? Math.round((phases.endgame / phaseTotal) * 100) : 0,
        delta: sorted.length >= 4 ? Math.round((recentPhases.endgame / recentTotal) * 100 - (earlyPhases.endgame / earlyTotal) * 100) : 0
      }
    ],
    worstMoves: worstMoves.slice(0, 8)
  };
}

function isMistakeOrWorse(type) {
  return type === 'mistake' || type === 'blunder' || type === 'miss';
}

// ---------------------------------------------------------------------------
// 3. TACTICS ELO REPORT
// ---------------------------------------------------------------------------
export function buildTacticsReport(library = [], profile = null) {
  const baselineElo = profile?.baselineElo || 1200;
  const peer = peerBracketForElo(baselineElo);
  const pillar = profile?.pillars?.find((p) => p.id === 'tactics') || null;
  const sorted = [...(Array.isArray(library) ? library : [])]
    .filter((item) => Array.isArray(item?.review?.records) && item.review.records.length > 0)
    .sort((a, b) => itemTimestamp(a) - itemTimestamp(b));

  const motifStats = {
    pins: { label: 'Pins', found: 0, total: 0 },
    forks: { label: 'Forks', found: 0, total: 0 },
    discoveries: { label: 'Discoveries', found: 0, total: 0 },
    trapped: { label: 'Trapped pieces', found: 0, total: 0 },
    other: { label: 'Other tactics', found: 0, total: 0 }
  };
  const hangingStats = {
    q: { label: 'Queen', found: 0, total: 0 },
    r: { label: 'Rook', found: 0, total: 0 },
    b: { label: 'Bishop', found: 0, total: 0 },
    n: { label: 'Knight', found: 0, total: 0 }
  };
  const mateStats = {
    m1: { label: 'Mate in 1', found: 0, total: 0 },
    m2: { label: 'Mate in 2', found: 0, total: 0 },
    m3: { label: 'Mate in 3+', found: 0, total: 0 }
  };

  let tacticsTotal = 0;
  let tacticsFound = 0;
  let costlyMisses = 0;
  const collection = [];

  let allowedMoments = 0;

  sorted.forEach((item, gameIdx) => {
    const color = resolvePlayerColor(item);
    const records = item.review.records;
    const opp = opponentName(item, color);
    const dt = shortDate(item);

    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (!rec.prevFen || !rec.fen) continue;
      const type = rec.classification?.type || '';
      if (type === 'book') continue;
      const isPlayerMove = rec.color === color;
      const sanStr = String(rec.san || '');
      const isForcing = sanStr.includes('x') || sanStr.includes('+') || sanStr.includes('#') || sanStr.includes('=');
      const isErrorOrSharp = ERROR_TYPES.has(type) || type === 'brilliant' || type === 'great';

      // Opponent moves only feed the "Allowed" filter tab (capped) and only matter on forcing/sharp replies
      if (!isPlayerMove) {
        if (allowedMoments >= 20) continue;
        if (!isForcing && !isErrorOrSharp) continue;
      } else if (!isForcing && !isErrorOrSharp) {
        // Quiet non-error king moves or castling cannot create forks/pins/skewers
        if (sanStr.startsWith('O-') || sanStr.startsWith('K')) continue;
      }

      const isGood = GOOD_TYPES.has(type) || rec.uci === rec.classification?.bestMoveUci;
      const motifs = cachedDetectMoveMotifs(rec, { records, index: i });
      const pieceType = movedPieceType(rec.prevFen, rec.classification?.bestMoveUci || rec.uci);
      const pieceLabel = PIECE_NAMES[pieceType] || 'Piece';

      const pushMoment = (category, motifType, found, side = isPlayerMove ? (found ? 'found' : 'missed') : 'allowed') => {
        if (side === 'allowed') allowedMoments += 1;
        collection.push({
          id: `${item.id || gameIdx}-${i}-${category}`,
          category,
          side,
          result: found ? 'found' : 'missed',
          motifType,
          piece: pieceLabel,
          prevFen: rec.prevFen,
          playedUci: rec.uci || '',
          bestMoveUci: rec.classification?.bestMoveUci || rec.uci || '',
          san: rec.san || '',
          moveNumber: rec.moveNumber || Math.floor(i / 2) + 1,
          color: rec.color || color,
          gameTitle: item.title || `vs ${opp}`,
          opponent: opp,
          date: dt,
          review: item.review
        });
      };

      if (type === 'brilliant' || type === 'great') {
        pushMoment('brilliant', type === 'brilliant' ? 'Brilliant' : 'Great', true, isPlayerMove ? 'found' : 'allowed');
      }

      // Motif classification using real top-level detectMoveMotifs properties
      let motifKey = null;
      let motifName = null;
      if (motifs.pinOrSkewer || motifs.missedPinOrSkewer || motifs.allowedPinOrSkewer) {
        motifKey = 'pins';
        motifName = motifs.pinOrSkewer?.kind === 'skewer' || motifs.missedPinOrSkewer?.kind === 'skewer' ? 'Skewer' : 'Pin';
      } else if (motifs.fork || motifs.missedFork || motifs.allowedFork) {
        motifKey = 'forks';
        motifName = 'Fork';
      } else if (motifs.discovered || motifs.missedDiscovered || motifs.allowedDiscovered) {
        motifKey = 'discoveries';
        motifName = 'Discovery';
      } else if (motifs.trappedPiece) {
        motifKey = 'trapped';
        motifName = 'Trapped piece';
      } else if (
        motifs.deflection || motifs.capturingDefender || motifs.intermezzo
        || motifs.overloading || motifs.attraction || motifs.xrayAttack
        || motifs.missedRemovingDefender
      ) {
        motifKey = 'other';
        motifName = motifs.deflection ? 'Deflection'
          : (motifs.capturingDefender || motifs.missedRemovingDefender) ? 'Removing defender'
            : motifs.intermezzo ? 'Intermezzo'
              : motifs.overloading ? 'Overloading'
                : motifs.xrayAttack ? 'X-ray attack'
                  : 'Tactic';
      }

      if (motifKey && isPlayerMove) {
        const missedAny = Boolean(
          motifs.missedFork || motifs.missedPinOrSkewer || motifs.missedDiscovered
          || motifs.missedRemovingDefender || motifs.allowedFork || motifs.allowedPinOrSkewer || motifs.allowedDiscovered
        );
        const found = isGood && !missedAny;
        motifStats[motifKey].total += 1;
        tacticsTotal += 1;
        if (found) {
          motifStats[motifKey].found += 1;
          tacticsFound += 1;
        } else if (Number(rec.classification?.winDrop || 0) >= 12) {
          costlyMisses += 1;
        }
        pushMoment('tactics', motifName, found, found ? 'found' : 'missed');
      } else if (motifKey && !isPlayerMove && isGood) {
        pushMoment('tactics', motifName, false, 'allowed');
      }

      // Hanging pieces (real wonFreePiece / missedFreePiece / hungMovedPiece / hungOtherPiece)
      const capPiece = capturedPieceType(rec.prevFen, rec.classification?.bestMoveUci || rec.uci);
      if (isPlayerMove && (motifs.missedFreePiece || motifs.wonFreePiece || (rec.san?.includes('x') && capPiece && hangingStats[capPiece]))) {
        const target = capPiece && hangingStats[capPiece] ? capPiece : 'n';
        const found = !motifs.missedFreePiece && isGood;
        hangingStats[target].total += 1;
        if (found) {
          hangingStats[target].found += 1;
          if (motifs.wonFreePiece) {
            pushMoment('hanging', `Won ${PIECE_NAMES[target]}`, true, 'found');
          }
        } else if (motifs.missedFreePiece) {
          costlyMisses += 1;
          pushMoment('hanging', `Missed ${PIECE_NAMES[target]}`, false, 'missed');
        }
      } else if (isPlayerMove && (motifs.hungMovedPiece || motifs.hungOtherPiece)) {
        pushMoment('hanging', 'Hung piece', false, 'allowed');
      }

      // Mates (real mateBefore / mateAfter / isCheckmate / forced mate cp)
      const beforeCp = Number(rec.classification?.beforeCp ?? 0) * (color === 'w' ? 1 : -1);
      const missedMate = Boolean(motifs.mateBefore && motifs.mateBefore > 0 && !motifs.isCheckmate && (!motifs.mateAfter || motifs.mateAfter <= 0));
      const isMateOpp = isPlayerMove && (motifs.isCheckmate || missedMate || beforeCp >= 9000);
      if (isMateOpp) {
        const mateDistance = motifs.isCheckmate || beforeCp >= 9900 || motifs.mateBefore === 1
          ? 1
          : (beforeCp >= 9800 || motifs.mateBefore === 2 ? 2 : 3);
        const bucket = mateDistance === 1 ? 'm1' : mateDistance === 2 ? 'm2' : 'm3';
        const found = !missedMate && (motifs.isCheckmate || isGood);
        mateStats[bucket].total += 1;
        if (found) mateStats[bucket].found += 1;
        else costlyMisses += 1;
        pushMoment('mates', `Mate in ${mateDistance === 3 ? '3+' : mateDistance}`, found, found ? 'found' : 'missed');
      }
    }
  });

  const peerFoundPct = Math.round(52 + peer.tier * 28);
  const peerCostlyMisses = round2(1.8 - peer.tier * 1.1);
  const tacticsFoundPct = tacticsTotal ? Math.round((tacticsFound / tacticsTotal) * 100) : 0;
  const gamesCount = Math.max(1, sorted.length);
  const costlyMissesPerGame = round2(costlyMisses / gamesCount);

  const statusTag = (pct, peerPct, total) => {
    if (!total) return 'No data';
    if (pct >= peerPct + 6) return 'Strong';
    if (pct >= peerPct - 8) return 'Mixed';
    return 'Needs work';
  };

  const trendPoints = buildTrendSeries(sorted, baselineElo, pillar?.elo ?? null, (item, color) => {
    const own = item.review.records.filter((r) => {
      if (r.color !== color) return false;
      const beforeCp = Number(r.classification?.beforeCp);
      const type = r.classification?.type || '';
      return /[x+#]/.test(String(r.san || ''))
        || (Number.isFinite(beforeCp) && Math.abs(beforeCp) >= 180)
        || ['brilliant', 'great', 'miss', 'blunder'].includes(type);
    });
    if (!own.length) return null;
    const hits = own.filter((r) => GOOD_TYPES.has(r.classification?.type)).length;
    return clamp(28 + (hits / own.length) * 70, 20, 96);
  });

  return {
    id: 'tactics',
    title: 'Tactics',
    elo: sorted.length ? (pillar?.elo ?? baselineElo) : null,
    delta: pillar?.eloDelta ?? 0,
    peerBracket: peer.label,
    gamesCount: sorted.length,
    trendPoints,
    heroMetrics: [
      {
        label: 'Tactics found',
        value: tacticsTotal ? `${tacticsFoundPct}%` : '—',
        pct: tacticsFoundPct,
        peerPct: peerFoundPct
      },
      {
        label: 'Costly misses a game',
        value: sorted.length ? `${costlyMissesPerGame.toFixed(1)}` : '—',
        pct: sorted.length ? clamp((costlyMissesPerGame / 3.5) * 100, 4, 100) : 0,
        peerPct: clamp((peerCostlyMisses / 3.5) * 100, 10, 90),
        lowerIsBetter: true
      }
    ],
    motifs: Object.entries(motifStats).map(([id, row], idx) => {
      const pct = row.total ? Math.round((row.found / row.total) * 100) : 0;
      const peerPct = Math.round(peerFoundPct + (idx === 1 ? 6 : idx === 3 ? -8 : 0));
      return {
        id,
        label: row.label,
        found: row.found,
        total: row.total,
        pct,
        peerPct,
        delta: row.total ? pct - peerPct : 0
      };
    }),
    hanging: Object.entries(hangingStats).map(([id, row], idx) => {
      const pct = row.total ? Math.round((row.found / row.total) * 100) : 0;
      const peerPct = Math.round(74 + peer.tier * 18 - idx * 3);
      return {
        id,
        label: row.label,
        found: row.found,
        total: row.total,
        pct,
        peerPct,
        status: statusTag(pct, peerPct, row.total)
      };
    }),
    mateDepth: Object.entries(mateStats).map(([id, row], idx) => {
      const pct = row.total ? Math.round((row.found / row.total) * 100) : 0;
      const peerPct = Math.round(82 + peer.tier * 12 - idx * 16);
      return {
        id,
        label: row.label,
        found: row.found,
        total: row.total,
        pct,
        peerPct,
        status: statusTag(pct, peerPct, row.total)
      };
    }),
    collection,
    peerFoundPct
  };
}

// ---------------------------------------------------------------------------
// 4. CONVERSION ELO REPORT
// ---------------------------------------------------------------------------
export function buildConversionReport(library = [], profile = null) {
  const baselineElo = profile?.baselineElo || 1200;
  const peer = peerBracketForElo(baselineElo);
  const pillar = profile?.pillars?.find((p) => p.id === 'conversion') || null;
  const sorted = [...(Array.isArray(library) ? library : [])]
    .filter((item) => Array.isArray(item?.review?.records) && item.review.records.length > 0)
    .sort((a, b) => itemTimestamp(a) - itemTimestamp(b));

  let wonReached = 0;
  let wonConverted = 0;
  let throwsCount = 0;
  let lostReached = 0;
  let lostSaved = 0;
  let oppMistakes = 0;
  let oppMistakesPunished = 0;
  let skippedTrades = 0;
  const endgameAccs = [];
  const entryCounts = { better: 0, equal: 0, worse: 0 };

  const ahead = {
    300: { threshold: '+3', total: 0, won: 0, drawn: 0, lost: 0 },
    500: { threshold: '+5', total: 0, won: 0, drawn: 0, lost: 0 },
    800: { threshold: '+8', total: 0, won: 0, drawn: 0, lost: 0 }
  };
  const behind = {
    300: { threshold: '-3', total: 0, won: 0, drawn: 0, lost: 0 },
    500: { threshold: '-5', total: 0, won: 0, drawn: 0, lost: 0 },
    800: { threshold: '-8', total: 0, won: 0, drawn: 0, lost: 0 }
  };

  const skippedBoards = [];
  const thrownBoards = [];

  sorted.forEach((item, gameIdx) => {
    const color = resolvePlayerColor(item);
    const sign = color === 'w' ? 1 : -1;
    const records = item.review.records;
    const outcome = outcomeForColor(item.review.headers?.Result, color);
    const opp = opponentName(item, color);
    const dt = shortDate(item);

    let maxCp = -Infinity;
    let minCp = Infinity;
    let endgameEntered = false;

    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      const beforeCp = Number(rec.classification?.beforeCp ?? 0) * sign;
      const afterCp = Number(rec.classification?.afterCp ?? 0) * sign;
      if (Number.isFinite(beforeCp)) {
        if (beforeCp > maxCp) maxCp = beforeCp;
        if (beforeCp < minCp) minCp = beforeCp;
      }
      if (Number.isFinite(afterCp)) {
        if (afterCp > maxCp) maxCp = afterCp;
        if (afterCp < minCp) minCp = afterCp;
      }

      const phase = phaseForRecord(rec, i);
      if (phase === 'endgame' && !endgameEntered) {
        endgameEntered = true;
        if (beforeCp >= 100) entryCounts.better += 1;
        else if (beforeCp <= -100) entryCounts.worse += 1;
        else entryCounts.equal += 1;
      }

      if (rec.color === color) {
        if (phase === 'endgame') {
          const recAcc = deriveRecordAccuracy(rec);
          if (recAcc !== null) endgameAccs.push(recAcc);
        }

        // Did we punish an opponent mistake?
        const prev = records[i - 1];
        if (prev && prev.color !== color && ['mistake', 'blunder'].includes(prev.classification?.type)) {
          oppMistakes += 1;
          if (GOOD_TYPES.has(rec.classification?.type)) oppMistakesPunished += 1;
        }

        // Thrown winning position
        const winDrop = Math.round(Number(rec.classification?.winDrop ?? (Number(rec.classification?.loss || 0) * 100)));
        if (beforeCp >= 250 && afterCp <= 80 && winDrop >= 22) {
          throwsCount += 1;
          if (rec.prevFen && rec.uci) {
            thrownBoards.push({
              id: `${item.id || gameIdx}-${i}-thrown`,
              prevFen: rec.prevFen,
              playedUci: rec.uci,
              bestMoveUci: rec.classification?.bestMoveUci || '',
              playedSan: rec.san || '',
              bestSan: uciToSan(rec.prevFen, rec.classification?.bestMoveUci || '') || rec.classification?.bestMove || '',
              moveNumber: rec.moveNumber || Math.floor(i / 2) + 1,
              color,
              winDrop,
              outcome: outcome || 'draw',
              opponent: opp,
              date: dt,
              review: item.review
            });
          }
        }

        // Winning trade skipped: clearly ahead (+250cp), best move is a capture of >= minor piece, played move is non-capture and drops >= 8%
        const bestUci = rec.classification?.bestMoveUci || '';
        const bestCap = capturedPieceType(rec.prevFen, bestUci);
        if (beforeCp >= 220 && bestCap && (PIECE_VALUES[bestCap] || 0) >= 3 && !String(rec.san || '').includes('x') && winDrop >= 8) {
          skippedTrades += 1;
          if (rec.prevFen && rec.uci) {
            skippedBoards.push({
              id: `${item.id || gameIdx}-${i}-trade`,
              prevFen: rec.prevFen,
              playedUci: rec.uci,
              bestMoveUci: bestUci,
              playedSan: rec.san || '',
              bestSan: uciToSan(rec.prevFen, bestUci) || rec.classification?.bestMove || '',
              moveNumber: rec.moveNumber || Math.floor(i / 2) + 1,
              color,
              winDrop,
              outcome: outcome || 'draw',
              opponent: opp,
              date: dt,
              review: item.review
            });
          }
        }
      }
    }

    if (maxCp >= 250 && outcome) {
      wonReached += 1;
      if (outcome === 'win') wonConverted += 1;
    }
    if (minCp <= -250 && outcome) {
      lostReached += 1;
      if (outcome === 'win' || outcome === 'draw') lostSaved += 1;
    }

    for (const key of [300, 500, 800]) {
      if (maxCp >= key && outcome) {
        ahead[key].total += 1;
        if (outcome === 'win') ahead[key].won += 1;
        else if (outcome === 'draw') ahead[key].drawn += 1;
        else ahead[key].lost += 1;
      }
      if (minCp <= -key && outcome) {
        behind[key].total += 1;
        if (outcome === 'win') behind[key].won += 1;
        else if (outcome === 'draw') behind[key].drawn += 1;
        else behind[key].lost += 1;
      }
    }
  });

  const gamesCount = Math.max(1, sorted.length);
  const wonConvertedPct = wonReached ? Math.round((wonConverted / wonReached) * 100) : 0;
  const throwsPerGame = round2(throwsCount / gamesCount);
  const endgameAccuracy = endgameAccs.length ? round1(endgameAccs.reduce((s, v) => s + v, 0) / endgameAccs.length) : 0;
  const lostSavedPct = lostReached ? Math.round((lostSaved / lostReached) * 100) : 0;
  const mistakesPunishedPct = oppMistakes ? Math.round((oppMistakesPunished / oppMistakes) * 100) : 0;
  const winningTradesSkippedPerGame = round2(skippedTrades / gamesCount);

  const entryTotal = Math.max(1, entryCounts.better + entryCounts.equal + entryCounts.worse);
  const peerWonConverted = Math.round(68 + peer.tier * 22);
  const peerEndgameAcc = Math.round(72 + peer.tier * 18);

  const trendPoints = buildTrendSeries(sorted, baselineElo, pillar?.elo ?? null, (item, color) => {
    const sign = color === 'w' ? 1 : -1;
    const outcome = outcomeForColor(item.review.headers?.Result, color);
    const maxAdv = Math.max(...item.review.records.map((r) => Number(r.classification?.beforeCp ?? 0) * sign), 0);
    if (maxAdv >= 250 && outcome) return outcome === 'win' ? 88 : outcome === 'draw' ? 56 : 26;
    const ownEg = item.review.records
      .filter((r, idx) => r.color === color && phaseForRecord(r, idx) === 'endgame')
      .map((r) => deriveRecordAccuracy(r))
      .filter(Number.isFinite);
    if (ownEg.length) return clamp(ownEg.reduce((s, v) => s + v, 0) / ownEg.length, 20, 96);
    return null;
  });

  const formatBucket = (row, mode) => {
    const t = Math.max(1, row.total);
    const wonPct = Math.round((row.won / t) * 100);
    const drawnPct = Math.round((row.drawn / t) * 100);
    const lostPct = Math.max(0, 100 - wonPct - drawnPct);
    const headlinePct = row.total === 0 ? 0 : mode === 'ahead' ? wonPct : Math.round(((row.won + row.drawn) / t) * 100);
    return { ...row, wonPct, drawnPct, lostPct, headlinePct };
  };

  const peerBetterEntry = Math.round(33 + peer.tier * 6);
  const peerEqualEntry = 30;
  const peerWorseEntry = 100 - peerBetterEntry - peerEqualEntry;

  return {
    id: 'conversion',
    title: 'Conversion',
    elo: sorted.length ? (pillar?.elo ?? baselineElo) : null,
    delta: pillar?.eloDelta ?? 0,
    peerBracket: peer.label,
    gamesCount: sorted.length,
    trendPoints,
    heroMetrics: [
      {
        label: 'Won positions converted',
        value: wonReached ? `${wonConvertedPct}%` : '—',
        pct: wonConvertedPct,
        peerPct: peerWonConverted
      },
      {
        label: 'Throws a game',
        value: sorted.length ? `${throwsPerGame.toFixed(2)}` : '—',
        pct: sorted.length ? clamp((throwsPerGame / 1.5) * 100, 4, 100) : 0,
        peerPct: clamp(((0.7 - peer.tier * 0.45) / 1.5) * 100, 10, 85),
        lowerIsBetter: true
      },
      {
        label: 'Endgame accuracy',
        value: endgameAccs.length ? `${endgameAccuracy}%` : '—',
        pct: endgameAccuracy,
        peerPct: peerEndgameAcc
      }
    ],
    endgameEntry: [
      { id: 'better', label: 'Better', pct: entryCounts.better ? Math.round((entryCounts.better / entryTotal) * 100) : 0, peerPct: peerBetterEntry },
      { id: 'equal', label: 'Equal', pct: entryCounts.equal ? Math.round((entryCounts.equal / entryTotal) * 100) : 0, peerPct: peerEqualEntry },
      { id: 'worse', label: 'Worse', pct: entryCounts.worse ? Math.round((entryCounts.worse / entryTotal) * 100) : 0, peerPct: peerWorseEntry }
    ],
    conversionMetrics: [
      { label: 'Lost positions saved', value: lostReached ? `${lostSavedPct}%` : '—', pct: lostSavedPct, peerPct: Math.round(18 + peer.tier * 14) },
      { label: 'Mistakes you punished', value: oppMistakes ? `${mistakesPunishedPct}%` : '—', pct: mistakesPunishedPct, peerPct: Math.round(52 + peer.tier * 24) },
      { label: 'Winning trades skipped', value: sorted.length ? `${winningTradesSkippedPerGame.toFixed(2)} a game` : '—', pct: sorted.length ? clamp((winningTradesSkippedPerGame / 1.5) * 100, 2, 100) : 0, peerPct: Math.round(30 - peer.tier * 14), lowerIsBetter: true }
    ],
    aheadBuckets: [ahead[300], ahead[500], ahead[800]].map((b) => formatBucket(b, 'ahead')),
    behindBuckets: [behind[300], behind[500], behind[800]].map((b) => formatBucket(b, 'behind')),
    boards: {
      skippedTrades: skippedBoards.sort((a, b) => b.winDrop - a.winDrop).slice(0, 6),
      thrownPositions: thrownBoards.sort((a, b) => b.winDrop - a.winDrop).slice(0, 6)
    }
  };
}

// ---------------------------------------------------------------------------
// 5. CLOCK ELO REPORT
// ---------------------------------------------------------------------------
export function buildClockReport(library = [], profile = null) {
  const baselineElo = profile?.baselineElo || 1200;
  const peer = peerBracketForElo(baselineElo);
  const pillar = profile?.pillars?.find((p) => p.id === 'clock') || null;
  const sorted = [...(Array.isArray(library) ? library : [])]
    .filter((item) => Array.isArray(item?.review?.records) && item.review.records.length > 0)
    .sort((a, b) => itemTimestamp(a) - itemTimestamp(b));

  let gamesWithClocks = 0;
  let timeTroubleGames = 0;
  let timeTroubleBlunders = 0;
  let gamesLostOnTime = 0;

  let openingTimeTotal = 0;
  let middlegameTimeTotal = 0;
  let endgameTimeTotal = 0;
  let openingMovesCount = 0;

  // Move-by-move accumulators for Moves 1..45
  const moveBuckets = Array.from({ length: 45 }, (_, idx) => ({
    move: idx + 1,
    timeSum: 0,
    timeCount: 0,
    accSum: 0,
    accCount: 0,
    blunders: 0,
    lowClockCount: 0
  }));

  let baseTimeSum = 0;

  for (const item of sorted) {
    const color = resolvePlayerColor(item);
    const records = item.review.records;
    const headers = item.review.headers || {};
    const clocks = parseClockSecondsList(item.review.pgn);
    const { base, inc } = parseTimeControlSeconds(headers.TimeControl, clocks);
    const hasClocks = Number.isFinite(base) && base >= 10 && clocks.length >= Math.min(records.length, 4) && clocks.some(Number.isFinite);
    const outcome = outcomeForColor(headers.Result, color);

    let prevOwnClock = base;
    let lastOwnClock = null;
    let enteredTimeTrouble = false;
    if (hasClocks) {
      gamesWithClocks += 1;
      baseTimeSum += base;
    }

    const totalPlies = Math.max(records.length, hasClocks ? clocks.length : 0);
    for (let i = 0; i < totalPlies; i += 1) {
      const rec = records[i] || null;
      const plyColor = rec?.color || (i % 2 === 0 ? 'w' : 'b');
      if (plyColor !== color) continue;
      const moveNum = Number(rec?.moveNumber) || Math.floor(i / 2) + 1;
      const bucket = moveNum >= 1 && moveNum <= 45 ? moveBuckets[moveNum - 1] : null;
      const acc = rec ? deriveRecordAccuracy(rec) : null;
      if (bucket && acc !== null) {
        bucket.accSum += acc;
        bucket.accCount += 1;
      }
      if (bucket && rec && ['blunder', 'mistake', 'miss'].includes(rec.classification?.type)) {
        bucket.blunders += 1;
      }

      if (!hasClocks) continue;
      const clk = clocks[i];
      if (!Number.isFinite(clk)) continue;
      const spent = clamp((prevOwnClock ?? base) - clk + inc, 0.5, Math.max(45, base * 0.35));
      prevOwnClock = clk;
      lastOwnClock = clk;

      const phase = rec ? phaseForRecord(rec, i) : (i < 16 ? 'opening' : i < 54 ? 'middlegame' : 'endgame');
      if (phase === 'opening') {
        openingTimeTotal += spent;
        openingMovesCount += 1;
      } else if (phase === 'middlegame') {
        middlegameTimeTotal += spent;
      } else {
        endgameTimeTotal += spent;
      }

      if (bucket) {
        bucket.timeSum += spent;
        bucket.timeCount += 1;
      }

      const isLow = clk <= Math.min(60, base * 0.15);
      if (isLow) {
        enteredTimeTrouble = true;
        if (bucket) bucket.lowClockCount += 1;
        if (rec?.classification?.type === 'blunder') timeTroubleBlunders += 1;
      }
    }

    if (
      outcome === 'loss' && (
        /time|timeout|flag/i.test(String(headers.Termination || ''))
        || (hasClocks && lastOwnClock !== null && lastOwnClock <= 1.5)
      )
    ) {
      gamesLostOnTime += 1;
    }

    if (enteredTimeTrouble) timeTroubleGames += 1;
  }

  const totalTime = Math.max(1, openingTimeTotal + middlegameTimeTotal + endgameTimeTotal);
  const openingPct = gamesWithClocks ? Math.round((openingTimeTotal / totalTime) * 100) : 0;
  const middlegamePct = gamesWithClocks ? Math.round((middlegameTimeTotal / totalTime) * 100) : 0;
  const endgamePct = gamesWithClocks ? Math.max(0, 100 - openingPct - middlegamePct) : 0;
  const openingSecPerMove = openingMovesCount ? round1(openingTimeTotal / openingMovesCount) : 0;

  const gamesInTimeTroublePct = gamesWithClocks ? Math.round((timeTroubleGames / gamesWithClocks) * 100) : 0;
  const timeTroubleBlundersPerGame = gamesWithClocks ? round1(timeTroubleBlunders / gamesWithClocks) : 0;

  // Scale peer move-time benchmark curve to the actual average base time control
  const avgBaseSec = gamesWithClocks ? (baseTimeSum / gamesWithClocks) : 600;
  const tcScale = clamp(avgBaseSec / 600, 0.15, 2.0);
  const peerMoveSeconds = (move) => {
    const peak = (13.5 + peer.tier * 2.5) * tcScale;
    const shape = Math.exp(-(((move - 19) / 14) ** 2));
    return round1(Math.max(0.8, (2.2 * tcScale) + peak * shape));
  };

  let bestBlunderWindow = null;
  let maxBlunderSum = 0;
  for (let start = 4; start <= 36; start += 1) {
    const sum = moveBuckets.slice(start, start + 7).reduce((s, b) => s + b.blunders, 0);
    if (sum > maxBlunderSum) {
      maxBlunderSum = sum;
      bestBlunderWindow = [start + 1, start + 7];
    }
  }

  let clockTightMove = null;
  let scrambleWindow = null;
  const lowClockMoves = moveBuckets.filter((b) => b.lowClockCount > 0).map((b) => b.move);
  if (lowClockMoves.length) {
    clockTightMove = lowClockMoves[0];
    const sStart = Math.max(clockTightMove, 8);
    const sEnd = Math.min(45, Math.max(sStart + 5, lowClockMoves[lowClockMoves.length - 1]));
    scrambleWindow = [sStart, sEnd];
  }

  const moveTimeCurve = moveBuckets.map((b) => ({
    move: b.move,
    avgSeconds: b.timeCount ? round1(b.timeSum / b.timeCount) : null,
    peerSeconds: peerMoveSeconds(b.move),
    accuracy: b.accCount ? round1(b.accSum / b.accCount) : null,
    inBlunderWindow: bestBlunderWindow ? (b.move >= bestBlunderWindow[0] && b.move <= bestBlunderWindow[1]) : false,
    inScrambleWindow: scrambleWindow ? (b.move >= scrambleWindow[0] && b.move <= scrambleWindow[1]) : false
  }));

  const trendPoints = buildTrendSeries(sorted, baselineElo, pillar?.elo ?? null, (item, color) => {
    const headers = item.review.headers || {};
    const clocks = parseClockSecondsList(item.review.pgn);
    const { base } = parseTimeControlSeconds(headers.TimeControl, clocks);
    if (!base || clocks.length < 4 || !clocks.some(Number.isFinite)) return null;
    const own = item.review.records.filter((r) => r.color === color);
    if (!own.length) return null;
    const lowErrs = own.filter((r, idx) => {
      const ply = Number.isFinite(Number(r.ply)) ? Number(r.ply) : (color === 'w' ? idx * 2 : idx * 2 + 1);
      return Number.isFinite(clocks[ply]) && clocks[ply] <= Math.min(60, base * 0.2) && ERROR_TYPES.has(r.classification?.type);
    }).length;
    const lostOnTime = outcomeForColor(headers.Result, color) === 'loss' && /time|timeout|flag/i.test(String(headers.Termination || ''));
    return clamp(86 - lowErrs * 14 - (lostOnTime ? 22 : 0), 18, 96);
  });

  return {
    id: 'clock',
    title: 'Clock',
    elo: gamesWithClocks ? (pillar?.elo ?? baselineElo) : (sorted.length && Number.isFinite(pillar?.elo) ? pillar.elo : null),
    delta: pillar?.eloDelta ?? 0,
    peerBracket: peer.label,
    gamesCount: sorted.length,
    gamesWithClocks,
    trendPoints,
    heroMetrics: [
      { label: 'Clock used in opening', value: gamesWithClocks ? `${openingPct}%` : '—', pct: gamesWithClocks ? openingPct : 0, peerPct: 24 },
      { label: 'Clock used in middlegame', value: gamesWithClocks ? `${middlegamePct}%` : '—', pct: gamesWithClocks ? middlegamePct : 0, peerPct: 50 },
      { label: 'Opening seconds a move', value: openingMovesCount ? `${openingSecPerMove}s` : '—', pct: openingMovesCount ? clamp((openingSecPerMove / (25 * tcScale)) * 100, 4, 100) : 0, peerPct: 32 }
    ],
    timeTrouble: {
      gamesInTimeTroublePct,
      timeTroubleBlundersPerGame,
      gamesLostOnTime,
      peerTimeTroublePct: Math.round(28 - peer.tier * 10)
    },
    moveTimeCurve,
    blunderWindow: bestBlunderWindow,
    scrambleWindow,
    clockTightMove,
    phaseDistribution: [
      { id: 'opening', label: 'Opening', pct: openingPct, peerPct: 26 },
      { id: 'middlegame', label: 'Middlegame', pct: middlegamePct, peerPct: 49 },
      { id: 'endgame', label: 'Endgame', pct: endgamePct, peerPct: 25 }
    ]
  };
}

export function buildAllDnaReports(library = [], profile = null) {
  return {
    opening: buildOpeningsReport(library, profile),
    blunders: buildBlundersReport(library, profile),
    tactics: buildTacticsReport(library, profile),
    conversion: buildConversionReport(library, profile),
    clock: buildClockReport(library, profile)
  };
}
