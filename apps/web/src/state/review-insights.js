import { Chess } from 'chess.js';
import { expectedScore } from '@openchesscoach/core';
import { buildGameClassificationSummary } from '../utils/review-metrics.js';

const GOOD_TYPES = new Set(['book', 'best', 'brilliant', 'great', 'only-move', 'excellent', 'good']);
const ERROR_TYPES = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function parseClockSecondsList(pgn) {
  const text = String(pgn || '');
  if (!text) return [];
  const clocks = [];
  const regex = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const h = Number(match[1]) || 0;
    const m = Number(match[2]) || 0;
    const s = Number(match[3]) || 0;
    clocks.push(h * 3600 + m * 60 + s);
  }
  return clocks;
}

function parseTimeControl(tc) {
  const raw = String(tc || '').trim();
  const match = raw.match(/^(\d+)(?:\+(\d+))?$/);
  if (!match) return { base: null, inc: 0 };
  return { base: Number(match[1]), inc: Number(match[2] || 0) };
}

function peerBracketLabel(elo) {
  const rating = Number.isFinite(Number(elo)) && Number(elo) > 100 ? Number(elo) : 1300;
  const low = Math.max(400, Math.floor(rating / 200) * 200);
  return { label: `${low}-${low + 199}`, low, high: low + 199, rating };
}

function pieceCountFromFen(fen) {
  if (!fen) return 32;
  const boardPart = String(fen).split(' ')[0] || '';
  return (boardPart.match(/[pnbrqkPNBRQK]/g) || []).length;
}

function phaseOfRecord(record, plyIndex) {
  const moveNum = Number(record?.moveNumber) || Math.floor(plyIndex / 2) + 1;
  if (moveNum <= 10 || record?.classification?.type === 'book') return 'opening';
  const pieces = pieceCountFromFen(record?.prevFen || record?.fen);
  if (pieces <= 14 || moveNum >= 32) return 'endgame';
  return 'middlegame';
}

function boardInfoFromFen(fen, color) {
  const result = { developedMinors: 0, centerPawnsOrPieces: 0, openFileRooks: 0, pawnIslands: 0 };
  if (!fen) return result;
  try {
    const chess = new Chess(fen);
    const board = chess.board();
    const backRank = color === 'w' ? 7 : 0;
    const centerSquares = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'f4', 'c5', 'f5']);
    const pawnFiles = new Set();
    const allPawnFiles = new Set();

    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1) {
        const cell = board[r][c];
        if (!cell) continue;
        if (cell.type === 'p') {
          allPawnFiles.add(c);
          if (cell.color === color) pawnFiles.add(c);
        }
        if (cell.color !== color) continue;
        if ((cell.type === 'n' || cell.type === 'b') && r !== backRank) {
          result.developedMinors += 1;
        }
        if (centerSquares.has(cell.square)) {
          result.centerPawnsOrPieces += 1;
        }
      }
    }

    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1) {
        const cell = board[r][c];
        if (cell && cell.color === color && cell.type === 'r') {
          if (!pawnFiles.has(c) || c === 3 || c === 4) {
            result.openFileRooks += 1;
          }
        }
      }
    }

    let inIsland = false;
    for (let c = 0; c < 8; c += 1) {
      if (pawnFiles.has(c)) {
        if (!inIsland) {
          result.pawnIslands += 1;
          inIsland = true;
        }
      } else {
        inIsland = false;
      }
    }
    return result;
  } catch (_error) {
    return result;
  }
}

function avgAccuracy(records) {
  const vals = records.map((r) => Number(r?.classification?.accuracy)).filter(Number.isFinite);
  if (!vals.length) return null;
  return round1(vals.reduce((s, v) => s + v, 0) / vals.length);
}

function qualityFromScore(score) {
  if (score >= 86) return 'best';
  if (score >= 76) return 'excellent';
  if (score >= 64) return 'good';
  if (score >= 52) return 'inaccuracy';
  if (score >= 40) return 'mistake';
  return 'blunder';
}

function stampFromAccuracy(acc, blunders) {
  if (!Number.isFinite(acc)) return { label: 'SOLID', tone: 'good' };
  if (acc >= 87 && blunders === 0) return { label: 'SHARP', tone: 'great' };
  if (acc >= 78 && blunders <= 1) return { label: 'GOOD', tone: 'good' };
  if (acc >= 66) return { label: 'AVERAGE', tone: 'warn' };
  return { label: 'SHAKY', tone: 'bad' };
}

function scoreSideForGame(records, color, clocks, tc) {
  const own = records.filter((r) => r.color === color);
  const opening = own.filter((r, idx) => phaseOfRecord(r, r.ply ?? idx * 2) === 'opening');
  const middlegame = own.filter((r, idx) => phaseOfRecord(r, r.ply ?? idx * 2) === 'middlegame');
  const tacticsMoves = own.filter((r) => /[x+#]/.test(String(r.san || '')) || ['brilliant', 'great', 'miss'].includes(r.classification?.type));
  const blunders = own.filter((r) => r.classification?.type === 'blunder').length;
  const mistakes = own.filter((r) => r.classification?.type === 'mistake').length;

  const acc = avgAccuracy(own) ?? 72;
  const openAcc = avgAccuracy(opening);
  const midAcc = avgAccuracy(middlegame);

  const tacticScore = tacticsMoves.length
    ? (tacticsMoves.filter((r) => GOOD_TYPES.has(r.classification?.type)).length / tacticsMoves.length) * 100
    : null;

  const sign = color === 'w' ? 1 : -1;
  let reachedWinning = false;
  let keptWinning = true;
  for (const r of records) {
    const cp = Number(r?.classification?.beforeCp ?? 0) * sign;
    const afterCp = Number(r?.classification?.afterCp ?? 0) * sign;
    if (cp >= 250) reachedWinning = true;
    if (reachedWinning && afterCp < 60 && r.color === color && Number(r?.classification?.winDrop || 0) >= 20) {
      keptWinning = false;
    }
  }
  const convScore = reachedWinning ? (keptWinning ? 88 : 42) : null;
  const blunderScore = own.length ? clamp(95 - blunders * 26 - mistakes * 10, 20, 96) : null;

  let clockScore = null;
  if (tc.base && clocks.length >= 4) {
    let lowBlunders = 0;
    own.forEach((r) => {
      const clk = clocks[r.ply];
      if (Number.isFinite(clk) && clk <= Math.min(45, tc.base * 0.12) && ERROR_TYPES.has(r.classification?.type)) {
        lowBlunders += 1;
      }
    });
    clockScore = clamp(84 - lowBlunders * 18, 30, 92);
  }

  return {
    acc,
    openAcc,
    midAcc,
    blunders,
    mistakes,
    stamp: stampFromAccuracy(acc, blunders),
    pillars: {
      opening: openAcc !== null ? { quality: qualityFromScore(openAcc), delta: Math.round((openAcc - 74) * 0.45) } : null,
      tactics: tacticScore !== null ? { quality: qualityFromScore(tacticScore), delta: Math.round((tacticScore - 72) * 0.4) } : null,
      conversion: convScore !== null ? { quality: qualityFromScore(convScore), delta: Math.round((convScore - 70) * 0.35) } : null,
      blunders: blunderScore !== null ? { quality: qualityFromScore(blunderScore), delta: Math.round((blunderScore - 75) * 0.4) } : null,
      clock: clockScore !== null ? { quality: qualityFromScore(clockScore), delta: Math.round((clockScore - 72) * 0.3) } : null
    }
  };
}

/**
 * Builds comprehensive single-game insights (Principles, Where you stand vs peers,
 * Accuracy per move, Time per move, and 5-pillar Coach Review) purely from the
 * reviewed game data so the Game Review page can fill desktop space with genuine
 * coaching value.
 */
export function buildGameInsights(review, focusColor = 'w') {
  const records = Array.isArray(review?.records) ? review.records : [];
  const headers = review?.headers || {};
  const color = focusColor === 'b' ? 'b' : 'w';
  const sign = color === 'w' ? 1 : -1;
  const own = records.filter((r) => r.color === color);

  const playerElo = Number(color === 'w' ? headers.WhiteElo : headers.BlackElo) || 1300;
  const peer = peerBracketLabel(playerElo);
  const clocks = parseClockSecondsList(review?.pgn);
  const tc = parseTimeControl(headers.TimeControl);

  // 1. Overall win-chance / control index across the game for focusColor
  const winChances = records.map((r) => {
    const cp = Number(r?.engineAfter?.rawCp ?? r?.classification?.afterCp);
    if (!Number.isFinite(cp)) return 0.5;
    const whiteWin = expectedScore(cp, 'w');
    return color === 'w' ? whiteWin : 1 - whiteWin;
  });
  const avgWinChance = winChances.length
    ? Math.round((winChances.reduce((s, v) => s + v, 0) / winChances.length) * 100)
    : 50;

  // 2. Chess Principles (Opening + Middlegame) derived from actual FENs & moves
  const openingRecords = own.filter((r) => (r.moveNumber || 1) <= 12);
  const middleRecords = own.filter((r) => (r.moveNumber || 1) > 10 && (r.moveNumber || 1) <= 32);
  const move10Rec = records[Math.min(records.length - 1, 19)] || null;
  const move22Rec = records[Math.min(records.length - 1, 43)] || move10Rec;
  const openBoard = boardInfoFromFen(move10Rec?.fen, color);
  const midBoard = boardInfoFromFen(move22Rec?.fen, color);

  const castleRec = own.find((r) => r.san === 'O-O' || r.san === 'O-O-O');
  const castleEarly = Boolean(castleRec && (castleRec.moveNumber || 99) <= 12);
  const centerGoodMoves = openingRecords.filter((r) => /[de][45]|c[45]|f[45]/.test(String(r.san || '')) && GOOD_TYPES.has(r.classification?.type));
  const captureMoves = middleRecords.filter((r) => String(r.san || '').includes('x'));
  const goodCaptures = captureMoves.filter((r) => GOOD_TYPES.has(r.classification?.type));
  const kingDangerBlunder = middleRecords.find((r) => r.classification?.type === 'blunder' && Number(r.classification?.winDrop || 0) >= 20);
  const activeMidMoves = middleRecords.filter((r) => ['best', 'brilliant', 'great', 'excellent'].includes(r.classification?.type));
  const rookMove = middleRecords.find((r) => String(r.san || '').startsWith('R'));

  const openingPrinciples = [
    {
      id: 'develop',
      label: 'Develop pieces',
      score: Math.min(5, openBoard.developedMinors + (openingRecords.some((r) => r.classification?.type === 'best') ? 1 : 0)),
      dots: Math.min(3, Math.max(0, openBoard.developedMinors)),
      targetPly: openingRecords[Math.min(openingRecords.length - 1, 4)]?.ply ?? null
    },
    {
      id: 'center',
      label: 'Control the center',
      score: Math.min(5, openBoard.centerPawnsOrPieces + (centerGoodMoves.length >= 2 ? 1 : 0)),
      dots: Math.min(3, centerGoodMoves.length),
      targetPly: centerGoodMoves[0]?.ply ?? openingRecords[0]?.ply ?? null
    },
    {
      id: 'castle',
      label: 'Castle early',
      score: castleEarly ? 3 : castleRec ? 1 : 0,
      dots: castleEarly ? 1 : 0,
      targetPly: castleRec?.ply ?? null
    }
  ];

  const middlegamePrinciples = [
    {
      id: 'active',
      label: 'Active pieces',
      score: activeMidMoves.length ? Math.min(9, activeMidMoves.length * 2) : Math.min(4, openBoard.developedMinors),
      dots: Math.min(3, activeMidMoves.length),
      targetPly: activeMidMoves[0]?.ply ?? null
    },
    {
      id: 'king',
      label: 'Guard your king',
      score: kingDangerBlunder ? -4 : castleRec ? 3 : 0,
      dots: kingDangerBlunder ? 1 : 0,
      targetPly: kingDangerBlunder?.ply ?? castleRec?.ply ?? null
    },
    {
      id: 'trades',
      label: 'Trade wisely',
      score: captureMoves.length ? Math.round(((goodCaptures.length / captureMoves.length) - 0.35) * 10) : 0,
      dots: Math.min(3, goodCaptures.length),
      targetPly: captureMoves[0]?.ply ?? null
    },
    {
      id: 'rooks',
      label: 'Rooks on open files',
      score: Math.min(7, midBoard.openFileRooks * 3 + (rookMove ? 2 : 0)),
      dots: Math.min(2, midBoard.openFileRooks),
      targetPly: rookMove?.ply ?? null
    },
    {
      id: 'pawns',
      label: 'Keep pawns together',
      score: midBoard.pawnIslands > 0 ? clamp((4 - midBoard.pawnIslands) * 2, -2, 6) : 0,
      dots: midBoard.pawnIslands > 0 && midBoard.pawnIslands <= 2 ? 1 : 0,
      targetPly: move22Rec?.ply ?? null
    }
  ];

  // 3. Where you stand this game (peer comparison vs rating bracket)
  const expectedPeerAcc = clamp(58 + ((peer.rating - 600) / 1600) * 26, 56, 88);
  const gameAcc = Number(review?.summaries?.[color]?.accuracy);
  const ownAcc = Number.isFinite(gameAcc) ? gameAcc : (avgAccuracy(own) ?? 72);
  const openAcc = avgAccuracy(openingRecords) ?? ownAcc;
  const midAcc = avgAccuracy(middleRecords) ?? ownAcc;
  const ownBlunders = own.filter((r) => r.classification?.type === 'blunder').length;
  const expectedBlunders = clamp(2.8 - ((peer.rating - 600) / 1600) * 2.1, 0.4, 3.0);

  const standRow = (id, label, deltaNormalized) => {
    const norm = clamp(deltaNormalized, -1, 1);
    let verdict = '≈ your level';
    let tone = 'neutral';
    if (norm >= 0.35) {
      const topPct = Math.max(5, Math.round(50 - norm * 42));
      verdict = `top ${topPct}%`;
      tone = 'good';
    } else if (norm <= -0.35) {
      verdict = 'below avg';
      tone = 'warn';
    }
    return { id, label, norm, verdict, tone };
  };

  const whereYouStand = [
    standRow('accuracy', 'Accuracy', (ownAcc - expectedPeerAcc) / 14),
    standRow('opening', 'Opening', (openAcc - (expectedPeerAcc + 2)) / 14),
    standRow('middlegame', 'Middlegame', (midAcc - (expectedPeerAcc - 1)) / 15),
    standRow('blunders', 'Blunders', (expectedBlunders - ownBlunders) / 2.2)
  ];

  // 4. Coach verdict bubble copy (context-aware, never generic boilerplate)
  let coachVerdict = 'Evenly contested game with balanced play across both sides.';
  if (ownAcc >= expectedPeerAcc + 8 && ownBlunders === 0) {
    coachVerdict = `Clean, disciplined chess — your ${ownAcc.toFixed(1)}% accuracy stood well above the ${peer.label} benchmark with zero blunders.`;
  } else if (ownAcc >= expectedPeerAcc + 4) {
    coachVerdict = `Solid across the board, with your ${ownAcc.toFixed(1)}% accuracy a clear step above ${peer.label} peers.`;
  } else if (ownBlunders >= 2) {
    coachVerdict = `Strong ideas early, but ${ownBlunders} costly blunders decided the swings — step through the red markers to lock them down.`;
  } else if (openAcc >= midAcc + 8) {
    coachVerdict = `You came out of the opening ahead (${openAcc.toFixed(1)}%), while the middlegame transitions offered the sharpest chances.`;
  } else if (midAcc >= openAcc + 8) {
    coachVerdict = `Resilient middlegame recovery (${midAcc.toFixed(1)}%) after a bumpy start in the opening phase.`;
  }

  // 5. Coach Review 5-pillar comparison + move-icon Phase/Tactics/Overall classifications
  const whiteSummary = scoreSideForGame(records, 'w', clocks, tc);
  const blackSummary = scoreSideForGame(records, 'b', clocks, tc);
  const gameClassifications = buildGameClassificationSummary(review, records);
  const coachReviewRows = [
    { id: 'opening', label: 'Openings', w: whiteSummary.pillars.opening, b: blackSummary.pillars.opening },
    { id: 'tactics', label: 'Tactics', w: whiteSummary.pillars.tactics, b: blackSummary.pillars.tactics },
    { id: 'conversion', label: 'Conversion', w: whiteSummary.pillars.conversion, b: blackSummary.pillars.conversion },
    { id: 'blunders', label: 'Blunders', w: whiteSummary.pillars.blunders, b: blackSummary.pillars.blunders },
    { id: 'clock', label: 'Clock', w: whiteSummary.pillars.clock, b: blackSummary.pillars.clock }
  ];

  // 6. Accuracy per move (grouped by full move number for dual-line chart)
  const moveMap = new Map();
  records.forEach((rec, ply) => {
    const moveNum = Number(rec.moveNumber) || Math.floor(ply / 2) + 1;
    if (!moveMap.has(moveNum)) {
      moveMap.set(moveNum, { move: moveNum, wAcc: null, bAcc: null, wBlunder: false, bBlunder: false, wPly: null, bPly: null });
    }
    const row = moveMap.get(moveNum);
    const acc = Number(rec.classification?.accuracy);
    const isBlunder = rec.classification?.type === 'blunder';
    if (rec.color === 'w') {
      row.wAcc = Number.isFinite(acc) ? acc : null;
      row.wBlunder = isBlunder;
      row.wPly = ply;
    } else {
      row.bAcc = Number.isFinite(acc) ? acc : null;
      row.bBlunder = isBlunder;
      row.bPly = ply;
    }
  });
  const accuracySeries = [...moveMap.values()].sort((a, b) => a.move - b.move);

  // 7. Time per move (mirrored White/Black bars parsed from PGN [%clk])
  const timeSeries = [];
  if (tc.base && clocks.length >= 2) {
    let prevW = tc.base;
    let prevB = tc.base;
    const totalPlies = Math.max(records.length, clocks.length);
    const timeMap = new Map();
    for (let ply = 0; ply < totalPlies; ply += 1) {
      const clk = clocks[ply];
      if (!Number.isFinite(clk)) continue;
      const moveNum = Math.floor(ply / 2) + 1;
      if (!timeMap.has(moveNum)) timeMap.set(moveNum, { move: moveNum, wSec: 0, bSec: 0, wPly: ply, bPly: ply });
      const row = timeMap.get(moveNum);
      if (ply % 2 === 0) {
        const spent = clamp(Math.round(prevW - clk + tc.inc), 1, Math.max(90, Math.round(tc.base * 0.4)));
        prevW = clk;
        row.wSec = spent;
        row.wPly = ply;
      } else {
        const spent = clamp(Math.round(prevB - clk + tc.inc), 1, Math.max(90, Math.round(tc.base * 0.4)));
        prevB = clk;
        row.bSec = spent;
        row.bPly = ply;
      }
    }
    timeSeries.push(...[...timeMap.values()].sort((a, b) => a.move - b.move));
  }

  const maxWhiteTime = timeSeries.reduce((m, r) => (r.wSec > m.sec ? { move: r.move, sec: r.wSec } : m), { move: 0, sec: 0 });
  const maxBlackTime = timeSeries.reduce((m, r) => (r.bSec > m.sec ? { move: r.move, sec: r.bSec } : m), { move: 0, sec: 0 });

  return {
    focusColor: color,
    peerBracket: peer.label,
    winChance: avgWinChance,
    coachVerdict,
    principles: {
      opening: openingPrinciples,
      middlegame: middlegamePrinciples
    },
    whereYouStand,
    coachReview: {
      whiteStamp: {
        ...whiteSummary.stamp,
        quality: gameClassifications.overall.grades.w?.type || null,
        overallGrade: gameClassifications.overall.grades.w || null
      },
      blackStamp: {
        ...blackSummary.stamp,
        quality: gameClassifications.overall.grades.b?.type || null,
        overallGrade: gameClassifications.overall.grades.b || null
      },
      rows: coachReviewRows
    },
    gameClassifications,
    accuracyChart: {
      whiteName: headers.White || 'White',
      blackName: headers.Black || 'Black',
      whiteAccuracy: Number.isFinite(Number(review?.summaries?.w?.accuracy)) ? round1(Number(review.summaries.w.accuracy)) : (avgAccuracy(records.filter((r) => r.color === 'w')) ?? 0),
      blackAccuracy: Number.isFinite(Number(review?.summaries?.b?.accuracy)) ? round1(Number(review.summaries.b.accuracy)) : (avgAccuracy(records.filter((r) => r.color === 'b')) ?? 0),
      series: accuracySeries
    },
    timeChart: {
      hasClocks: timeSeries.length > 0,
      series: timeSeries,
      maxWhite: maxWhiteTime,
      maxBlack: maxBlackTime
    },
    sign
  };
}
