'use strict';

const { Chess } = require('chess.js');

const WIN_COEFFICIENT = 0.00368208;
function expectedScore(cp, color = 'w') {
  const signed = color === 'b' ? -Number(cp || 0) : Number(cp || 0);
  return 1 / (1 + Math.exp(-WIN_COEFFICIENT * signed));
}

const MAIA_ELO_BANDS = Object.freeze([1100, 1300, 1500, 1700, 1900]);

const PIECE_WORTH = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 });
const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);
const EXTENDED_CENTER = new Set(['c3', 'd3', 'e3', 'f3', 'c4', 'f4', 'c5', 'f5', 'c6', 'd6', 'e6', 'f6']);

function clampElo(elo) {
  const numeric = Number(elo);
  if (!Number.isFinite(numeric)) return 1500;
  let closest = MAIA_ELO_BANDS[0];
  let bestDist = Math.abs(numeric - closest);
  for (const band of MAIA_ELO_BANDS) {
    const dist = Math.abs(numeric - band);
    if (dist < bestDist) {
      bestDist = dist;
      closest = band;
    }
  }
  return closest;
}

function uciOf(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

function squareFile(sq) {
  return sq.charCodeAt(0) - 97;
}

function squareRank(sq) {
  return Number(sq[1]);
}

// Human cognitive prior for a legal move at a given target Elo.
// Higher values mean the move looks more "natural" to human pattern recognition
// (central development, natural recaptures, castling, checks, forward activity)
// while quiet backward king/rook prophylaxis or weird edge moves score lower
// at lower Elos and recover at 1900+.
function humanNaturalnessPrior(move, chessBefore, targetElo) {
  const skill = Math.max(0, Math.min(1, (targetElo - 1000) / 1000)); // 0.1 at 1100 -> 0.9 at 1900
  let score = 0;

  // Castling is universally intuitive for humans.
  if (move.san === 'O-O' || move.san === 'O-O-O') {
    score += 0.95;
  }

  // Checks immediately grab human attention (especially at 1100-1500).
  if (move.san.includes('+')) {
    score += 0.65 - skill * 0.25;
  }
  if (move.san.includes('#')) {
    score += 2.6;
  }

  // Captures are salient; winning or equal captures look very natural.
  if (move.captured) {
    const gain = (PIECE_WORTH[move.captured] || 1) - (PIECE_WORTH[move.piece] || 1);
    if (gain >= 0) {
      score += 0.75 + Math.min(0.8, gain * 0.14);
    } else {
      // Sacrificial captures feel counter-intuitive to lower-rated players.
      score -= (1 - skill) * 1.15;
    }
  }

  // Center control & development.
  if (CENTER_SQUARES.has(move.to)) score += 0.42;
  else if (EXTENDED_CENTER.has(move.to)) score += 0.18;

  const fromRank = squareRank(move.from);
  const toRank = squareRank(move.to);
  const forward = move.color === 'w' ? toRank - fromRank : fromRank - toRank;

  if (move.piece === 'n' || move.piece === 'b') {
    const onBackRank = (move.color === 'w' && fromRank === 1) || (move.color === 'b' && fromRank === 8);
    if (onBackRank && forward > 0) score += 0.52;
    else if (forward > 0) score += 0.18;
    else if (forward < 0 && !move.captured) score -= 0.24 * (1 - skill * 0.5);
  }

  // Quiet king moves (non-castling) and edge-pawn moves rarely occur to club players unless forced.
  if (move.piece === 'k' && move.san !== 'O-O' && move.san !== 'O-O-O' && !chessBefore.inCheck()) {
    score -= 0.65 * (1 - skill * 0.45);
  }

  if (move.piece === 'p') {
    const file = squareFile(move.from);
    if ((file === 0 || file === 7) && !move.captured) {
      score -= 0.22 * (1 - skill * 0.4);
    }
    if (move.promotion === 'q') score += 1.4;
  }

  // Pushing forward generally feels more human than passive retreats.
  if (forward > 0 && !move.captured) score += 0.1;

  return score;
}

function normalizeEngineLines(engineLines, turn) {
  const byUci = new Map();
  if (!Array.isArray(engineLines)) return byUci;
  for (let i = 0; i < engineLines.length; i += 1) {
    const line = engineLines[i];
    const uci = String(line?.bestMoveUci || line?.uci || '').trim().toLowerCase();
    if (!uci || uci.length < 4) continue;
    const rawCp = Number(line?.rawCp);
    const whiteCp = Number.isFinite(rawCp) ? rawCp : 0;
    const win = expectedScore(whiteCp, turn);
    const existing = byUci.get(uci);
    if (!existing || win > existing.win) {
      byUci.set(uci, { uci, rawCp: whiteCp, win, rank: i + 1, score: line?.score || null });
    }
  }
  return byUci;
}

function normalizeExplorerMoves(explorerMoves) {
  const byUci = new Map();
  let totalGames = 0;
  if (!Array.isArray(explorerMoves)) return { byUci, totalGames: 0 };
  for (const item of explorerMoves) {
    const uci = String(item?.uci || '').trim().toLowerCase();
    if (!uci || uci.length < 4) continue;
    const games = Math.max(0, Number(item?.white || 0) + Number(item?.draws || 0) + Number(item?.black || 0));
    if (games <= 0) continue;
    totalGames += games;
    byUci.set(uci, {
      uci,
      san: item?.san || null,
      games,
      white: Number(item?.white || 0),
      draws: Number(item?.draws || 0),
      black: Number(item?.black || 0)
    });
  }
  return { byUci, totalGames };
}

function buildComparisonVerdict({ targetElo, topHuman, engineBest, playedMove, source }) {
  const eloLabel = `${targetElo} Elo`;
  if (!topHuman) {
    return { tag: 'No legal moves', tone: 'neutral', summary: 'No legal moves available in this position.' };
  }

  if (playedMove) {
    const playedIsEngine = engineBest && playedMove.uci === engineBest.uci;
    const playedIsTopHuman = playedMove.uci === topHuman.uci;
    if (playedIsEngine && playedMove.probability >= 32) {
      return {
        tag: 'Natural best move',
        tone: 'good',
        summary: `${playedMove.san} is both Stockfish's top choice and a natural ${eloLabel} move (${playedMove.probability}% human likelihood).`
      };
    }
    if (playedIsEngine && playedMove.probability < 18) {
      return {
        tag: 'Engine-level find',
        tone: 'brilliant',
        summary: `${playedMove.san} matches Stockfish #1, yet only ~${playedMove.probability}% of ${eloLabel} players find it (${topHuman.san} is the usual human reflex at ${topHuman.probability}%).`
      };
    }
    if (!playedIsEngine && playedIsTopHuman) {
      return {
        tag: `Typical ${eloLabel} instinct`,
        tone: 'warn',
        summary: `${playedMove.san} is the #1 human reflex at ${eloLabel} (${playedMove.probability}%), whereas Stockfish prefers ${engineBest?.san || 'another line'}.`
      };
    }
    if (!playedIsEngine && playedMove.probability >= 20) {
      return {
        tag: 'Common human choice',
        tone: 'neutral',
        summary: `${playedMove.san} is a common ${eloLabel} choice (${playedMove.probability}%). Stockfish's top move is ${engineBest?.san || topHuman.san}.`
      };
    }
    return {
      tag: 'Unusual choice',
      tone: 'neutral',
      summary: `${playedMove.san} is uncommon at ${eloLabel} (${playedMove.probability}%). Most humans play ${topHuman.san} (${topHuman.probability}%)${engineBest && engineBest.uci !== topHuman.uci ? `, while Stockfish favours ${engineBest.san}` : ''}.`
    };
  }

  if (engineBest && topHuman.uci === engineBest.uci) {
    return {
      tag: 'Human & engine agree',
      tone: 'good',
      summary: `Both ${eloLabel} players (${topHuman.probability}% via ${source === 'lichess-human' ? 'Lichess games' : 'Maia Elo model'}) and Stockfish agree on ${topHuman.san}.`
    };
  }
  return {
    tag: 'Human vs engine split',
    tone: 'warn',
    summary: `Most ${eloLabel} players choose ${topHuman.san} (${topHuman.probability}%), while Stockfish prefers ${engineBest?.san || topHuman.san}${engineBest ? ` (${engineBest.probability}% human likelihood)` : ''}.`
  };
}

/**
 * Estimates Elo-conditioned human move probabilities (Maia-style) and compares
 * them directly against Stockfish's engine lines.
 *
 * When real Lichess rated-bracket Explorer frequencies are provided, blends
 * them proportionally with the Elo-calibrated human policy model.
 */
function estimateMaiaMoves({
  fen,
  targetElo = 1500,
  engineLines = [],
  explorerMoves = [],
  playedUci = null
} = {}) {
  const elo = clampElo(targetElo);
  let chess;
  try {
    chess = new Chess(fen);
  } catch (_error) {
    return {
      elo,
      source: 'maia-model',
      totalGames: 0,
      moves: [],
      topHuman: null,
      engineBest: null,
      playedMove: null,
      verdict: { tag: 'Invalid position', tone: 'neutral', summary: 'Could not parse FEN.' }
    };
  }

  const legalMoves = chess.moves({ verbose: true });
  if (!legalMoves.length) {
    return {
      elo,
      source: 'maia-model',
      totalGames: 0,
      moves: [],
      topHuman: null,
      engineBest: null,
      playedMove: null,
      verdict: { tag: 'Game over', tone: 'neutral', summary: 'No legal moves in this position.' }
    };
  }

  const turn = chess.turn();
  const normalizedPlayed = playedUci ? String(playedUci).trim().toLowerCase() : null;
  const engineMap = normalizeEngineLines(engineLines, turn);
  const { byUci: explorerMap, totalGames } = normalizeExplorerMoves(explorerMoves);

  // Best engine win probability (fallback 0.5 when no engine lines provided)
  let topEngineUci = null;
  let topEngineWin = 0.5;
  for (const [uci, info] of engineMap.entries()) {
    if (topEngineUci === null || info.win > topEngineWin) {
      topEngineUci = uci;
      topEngineWin = info.win;
    }
  }

  // Elo-conditioned softmax sharpness:
  // Lower Elos rely more on visual naturalness heuristics & have flatter eval sensitivity;
  // Higher Elos track engine win-chance tightly while still respecting human naturalness.
  const skill = (elo - 1100) / 800; // 0.0 at 1100 -> 1.0 at 1900
  const engineWeight = 4.2 + skill * 7.8; // 4.2 at 1100 -> 12.0 at 1900
  const priorWeight = 1.25 - skill * 0.42; // 1.25 at 1100 -> 0.83 at 1900

  const rawEntries = legalMoves.map((move) => {
    const uci = uciOf(move);
    const engineInfo = engineMap.get(uci) || null;
    const explorerInfo = explorerMap.get(uci) || null;
    const naturalPrior = humanNaturalnessPrior(move, chess, elo);

    // Estimate win probability for moves outside Top-3 MultiPV
    let estimatedWin = topEngineWin - (0.12 + (1 - skill) * 0.04);
    if (engineInfo) {
      estimatedWin = engineInfo.win;
    } else if (move.captured) {
      const gain = (PIECE_WORTH[move.captured] || 1) - (PIECE_WORTH[move.piece] || 1);
      if (gain < -1) estimatedWin -= 0.14;
    }

    const logit = engineWeight * (estimatedWin - topEngineWin) + priorWeight * naturalPrior;
    return {
      uci,
      san: move.san,
      logit,
      naturalPrior,
      engineInfo,
      explorerInfo
    };
  });

  // Softmax over model logits
  const maxLogit = Math.max(...rawEntries.map((entry) => entry.logit));
  let modelSum = 0;
  for (const entry of rawEntries) {
    entry.modelProb = Math.exp(Math.max(-20, entry.logit - maxLogit));
    modelSum += entry.modelProb;
  }
  for (const entry of rawEntries) {
    entry.modelProb = modelSum > 0 ? entry.modelProb / modelSum : 1 / rawEntries.length;
  }

  // Blend real Lichess human Explorer data smoothly when games exist
  // Full explorer confidence once >= 40 human games in the bracket
  const explorerBlend = totalGames >= 8 ? Math.min(0.92, totalGames / (totalGames + 12)) : 0;
  const source = explorerBlend >= 0.45 ? 'lichess-human' : 'maia-model';

  const scored = rawEntries.map((entry) => {
    const explorerProb = totalGames > 0 ? (entry.explorerInfo?.games || 0) / totalGames : 0;
    const prob = explorerBlend > 0
      ? explorerBlend * explorerProb + (1 - explorerBlend) * entry.modelProb
      : entry.modelProb;
    return {
      uci: entry.uci,
      san: entry.san,
      rawProb: prob,
      probability: Math.max(1, Math.round(prob * 100)),
      games: entry.explorerInfo?.games || 0,
      isEngineBest: entry.uci === topEngineUci,
      isPlayed: Boolean(normalizedPlayed && entry.uci === normalizedPlayed),
      engineScore: entry.engineInfo?.score || null,
      engineRank: entry.engineInfo?.rank || null
    };
  });

  scored.sort((a, b) => b.rawProb - a.rawProb);

  // Normalize display percentages on top moves cleanly
  const ranked = scored.map((item, idx) => ({
    uci: item.uci,
    san: item.san,
    probability: Math.min(99, Math.max(1, Math.round(item.rawProb * 100))),
    rank: idx + 1,
    games: item.games,
    isEngineBest: item.isEngineBest,
    isPlayed: item.isPlayed,
    engineScore: item.engineScore,
    engineRank: item.engineRank
  }));

  const topMoves = ranked.slice(0, 4);
  const topHuman = ranked[0] || null;
  const engineBest = topEngineUci ? ranked.find((item) => item.uci === topEngineUci) || null : null;
  const playedMove = normalizedPlayed ? ranked.find((item) => item.uci === normalizedPlayed) || null : null;
  const verdict = buildComparisonVerdict({ targetElo: elo, topHuman, engineBest, playedMove, source });

  return {
    elo,
    source,
    totalGames,
    moves: topMoves,
    topHuman,
    engineBest,
    playedMove,
    verdict
  };
}

function deterministicUnitFromKey(key) {
  let hash = 2166136261;
  const text = String(key || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1000000) / 1000000;
}

/**
 * Selects a human-like move for a Maia-style sparring bot at any target Elo
 * (400-2200), combining MultiPV Stockfish evaluations, Lichess human opening
 * frequencies when available, and Elo-calibrated human naturalness priors.
 * Uses deterministic position-seeded selection by default (no Math.random).
 */
function selectMaiaBotMove({
  fen,
  targetElo = 1500,
  engineLines = [],
  explorerMoves = [],
  tilt = 0,
  random = null
} = {}) {
  const numericElo = Number(targetElo);
  const elo = Number.isFinite(numericElo) ? Math.max(400, Math.min(2400, Math.round(numericElo))) : 1500;
  const maiaBand = clampElo(elo);
  const chess = new Chess(fen);
  const legalMoves = chess.moves({ verbose: true });
  if (!legalMoves.length) return null;

  const turn = chess.turn();
  const engineMap = normalizeEngineLines(engineLines, turn);
  const { byUci: explorerMap, totalGames } = normalizeExplorerMoves(explorerMoves);

  let topEngineUci = null;
  let topEngineWin = 0.5;
  for (const [uci, info] of engineMap.entries()) {
    if (topEngineUci === null || info.win > topEngineWin) {
      topEngineUci = uci;
      topEngineWin = info.win;
    }
  }

  // Smooth skill progression across 400 -> 2200 Elo (0.0 at 400 -> 1.0 at 2200)
  const skill = Math.max(0, Math.min(1, (elo - 400) / 1800));
  const tiltLevel = Math.max(0, Math.min(5, Number(tilt) || 0));
  const effectiveSkill = Math.max(0, skill - tiltLevel * 0.035);

  const engineWeight = 1.8 + effectiveSkill * 12.7; // 1.8 at 400 -> 14.5 at 2200
  const priorWeight = 1.45 - effectiveSkill * 0.72; // 1.45 at 400 -> 0.73 at 2200
  const unsearchedDrop = 0.08 + effectiveSkill * 0.14; // stronger bots avoid moves outside Top-3 MultiPV
  const temperature = Math.max(0.45, 1.55 - effectiveSkill * 1.05 + tiltLevel * 0.05);

  const rawEntries = legalMoves.map((move) => {
    const uci = uciOf(move);
    const engineInfo = engineMap.get(uci) || null;
    const explorerInfo = explorerMap.get(uci) || null;
    const naturalPrior = humanNaturalnessPrior(move, chess, Math.max(1000, Math.min(2000, elo)));

    // Lower-rated Maia bots are extra tempted by early queen sorties & flashy checks
    let lowEloBias = 0;
    if (elo <= 700 && move.piece === 'q' && !move.captured) lowEloBias += 0.35;

    let estimatedWin = topEngineWin - unsearchedDrop;
    if (engineInfo) {
      estimatedWin = engineInfo.win;
    } else if (move.captured) {
      const gain = (PIECE_WORTH[move.captured] || 1) - (PIECE_WORTH[move.piece] || 1);
      if (gain < -1) estimatedWin -= 0.12 + effectiveSkill * 0.14;
    }

    const logit = (engineWeight * (estimatedWin - topEngineWin) + priorWeight * (naturalPrior + lowEloBias)) / temperature;
    return { move, uci, san: move.san, logit, engineInfo, explorerInfo, estimatedWin };
  });

  const maxLogit = Math.max(...rawEntries.map((entry) => entry.logit));
  let modelSum = 0;
  for (const entry of rawEntries) {
    entry.modelProb = Math.exp(Math.max(-20, entry.logit - maxLogit));
    modelSum += entry.modelProb;
  }
  for (const entry of rawEntries) {
    entry.modelProb = modelSum > 0 ? entry.modelProb / modelSum : 1 / rawEntries.length;
  }

  const explorerBlend = totalGames >= 8 ? Math.min(0.88, totalGames / (totalGames + 12)) : 0;
  const source = explorerBlend >= 0.45 ? 'lichess-human' : 'maia-model';

  const scored = rawEntries.map((entry) => {
    const explorerProb = totalGames > 0 ? (entry.explorerInfo?.games || 0) / totalGames : 0;
    const prob = explorerBlend > 0
      ? explorerBlend * explorerProb + (1 - explorerBlend) * entry.modelProb
      : entry.modelProb;
    return { ...entry, prob };
  });
  scored.sort((a, b) => b.prob - a.prob);

  // Mate-in-1 detection: players >= 1100 almost always spot immediate checkmate
  const mateInOne = scored.find((entry) => entry.san.includes('#'));
  if (mateInOne && elo >= 1000) {
    return {
      move: mateInOne.move,
      uci: mateInOne.uci,
      san: mateInOne.san,
      probability: Math.min(99, Math.max(1, Math.round(mateInOne.prob * 100))),
      source,
      elo,
      maiaBand,
      topHumanUci: scored[0].uci,
      imperfect: Boolean(topEngineUci && mateInOne.uci !== topEngineUci)
    };
  }

  // Restrict sampling pool to realistic top-K Maia candidates for this Elo level
  const topK = elo <= 600 ? 6 : elo <= 1200 ? 4 : elo <= 1600 ? 3 : 2;
  const pool = scored.slice(0, Math.min(topK, scored.length));
  const poolSum = pool.reduce((sum, entry) => sum + entry.prob, 0);

  const unit = typeof random === 'function'
    ? Math.max(0, Math.min(0.999999, Number(random()) || 0))
    : deterministicUnitFromKey(`${fen}|${elo}|${tiltLevel}`);

  let target = unit * poolSum;
  let picked = pool[0];
  for (const entry of pool) {
    target -= entry.prob;
    if (target <= 0) {
      picked = entry;
      break;
    }
  }

  return {
    move: picked.move,
    uci: picked.uci,
    san: picked.san,
    probability: Math.min(99, Math.max(1, Math.round(picked.prob * 100))),
    source,
    elo,
    maiaBand,
    topHumanUci: scored[0].uci,
    imperfect: Boolean(topEngineUci && picked.uci !== topEngineUci)
  };
}

module.exports = {
  MAIA_ELO_BANDS,
  clampElo,
  estimateMaiaMoves,
  selectMaiaBotMove
};
