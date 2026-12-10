// Chess DNA: five local, descriptive dimensions read from saved reviews.
//
// Every player-specific measure uses only moves made by the player whose
// username matches a game header. A dimension with no evidence is insufficient
// rather than a guessed zero. Scores are descriptive local summaries, not a
// rating, and they are never inferred from the opponent's moves.
//
// Two label sources are supported and never averaged together:
//   - chesscom-profile: games reviewed with the opt-in Chess.com profile. The
//     Chess.com win%-drop ladder is recomputed from the stored win drop and
//     centipawn loss, using the same edges as the profile branch.
//   - stored-classification: the classification saved with each reviewed move.
//
// A report uses profile games only when at least five such games and forty
// moves are available; otherwise it uses games reviewed without that profile.
import { parseClockComments } from '../utils/chess.js';

export const DNA_CONFIG = Object.freeze({
  minimums: Object.freeze({ games: 5, moves: 40 }),
  opening: Object.freeze({
    plyLimit: 20,
    // Errors per 100 opening moves; lower is better.
    errorPer100: Object.freeze({ strength: 5, steady: 9, watch: 14 })
  }),
  blunders: Object.freeze({
    // Blunders per 100 player moves; lower is better.
    per100: Object.freeze({ strength: 3, steady: 6, watch: 10 })
  }),
  conversion: Object.freeze({
    winningCp: 200,
    endgameMaxPieces: 10,
    // Win share (win = 1, draw = 0.5) after reaching a winning evaluation;
    // higher is better.
    winShare: Object.freeze({ strength: 0.85, steady: 0.72, watch: 0.60 })
  }),
  clock: Object.freeze({
    pressureShare: 0.20,
    minPressureMoves: 8,
    // Error-rate gap between low-clock and normal-clock moves, as a fraction
    // (0.05 = five percentage points); lower is better.
    errorGap: Object.freeze({ strength: 0.05, steady: 0.12, watch: 0.22 })
  }),
  tactics: Object.freeze({
    criticalCp: 250,
    // Share of critical moves that matched the stored engine best move;
    // higher is better.
    successShare: Object.freeze({ strength: 0.75, steady: 0.60, watch: 0.45 })
  }),
  trend: Object.freeze({ recentGames: 10, minGamesPerSide: 3 }),
  // Confidence labels are low, medium or high; the thresholds are descriptive.
  confidence: Object.freeze({
    mediumGames: 7,
    mediumMoves: 70,
    highGames: 12,
    highMoves: 160
  })
});

const ERROR_TYPES = new Set(['inaccuracy', 'mistake', 'blunder', 'miss']);
const CHESSCOM_EDGES = Object.freeze({ inaccuracy: 4, mistake: 6, blunder: 14 });
const CHESSCOM_BOOK = Object.freeze({ maxPly: 10, maxCentipawnLoss: 20 });
const BAND_LABELS = Object.freeze({
  strength: 'Strength',
  steady: 'Steady',
  watch: 'Watch',
  weakness: 'Weakness',
  insufficient: 'Insufficient'
});

function roundScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function scoreLower(value, bands) {
  if (!Number.isFinite(value) || value < 0) return null;
  if (value <= 0) return 100;
  const { strength, steady, watch } = bands;
  if (value <= strength) return roundScore(90 + 10 * (1 - value / strength));
  if (value <= steady) return roundScore(70 + 20 * (1 - (value - strength) / (steady - strength)));
  if (value <= watch) return roundScore(45 + 25 * (1 - (value - steady) / (watch - steady)));
  return roundScore(45 * (1 - (value - watch) / (watch * 2)));
}

function scoreHigher(value, bands) {
  if (!Number.isFinite(value) || value < 0) return null;
  if (value >= 1) return 100;
  const { strength, steady, watch } = bands;
  if (value >= strength) return roundScore(90 + 10 * ((value - strength) / (1 - strength)));
  if (value >= steady) return roundScore(70 + 20 * ((value - steady) / (strength - steady)));
  if (value >= watch) return roundScore(45 + 25 * ((value - watch) / (steady - watch)));
  return roundScore(45 * (value / watch));
}

function bandLower(value, bands) {
  if (!Number.isFinite(value)) return 'insufficient';
  if (value <= bands.strength) return 'strength';
  if (value <= bands.steady) return 'steady';
  if (value <= bands.watch) return 'watch';
  return 'weakness';
}

function bandHigher(value, bands) {
  if (!Number.isFinite(value)) return 'insufficient';
  if (value >= bands.strength) return 'strength';
  if (value >= bands.steady) return 'steady';
  if (value >= bands.watch) return 'watch';
  return 'weakness';
}

function confidenceFor(games, moves) {
  const { games: minGames, moves: minMoves } = DNA_CONFIG.minimums;
  if (games < minGames || moves < minMoves) return 'low';
  const cfg = DNA_CONFIG.confidence;
  if (games >= cfg.highGames && moves >= cfg.highMoves) return 'high';
  if (games >= cfg.mediumGames && moves >= cfg.mediumMoves) return 'medium';
  return 'low';
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function identityFor(item) {
  const username = String(item?.username || '').trim().toLowerCase();
  const headers = item?.review?.headers || {};
  if (username) {
    if (String(headers.White || '').trim().toLowerCase() === username) return 'w';
    if (String(headers.Black || '').trim().toLowerCase() === username) return 'b';
    return null;
  }
  if (item?.userColor === 'w' || item?.userColor === 'b') return item.userColor;
  return null;
}

function dateValueFor(item) {
  const raw = String(item?.review?.headers?.Date || '').trim();
  const match = raw.match(/^(\d{4})[.\-](\d{2})[.\-](\d{2})/);
  if (!match || match[1] === '????') return null;
  const value = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(value) ? value : null;
}

function opponentFor(item, playerColor) {
  const headers = item?.review?.headers || {};
  return playerColor === 'w' ? String(headers.Black || '') : String(headers.White || '');
}

function resultShareFor(item, playerColor) {
  const result = String(item?.review?.headers?.Result || '').trim();
  if (result === '1-0') return playerColor === 'w' ? 1 : 0;
  if (result === '0-1') return playerColor === 'w' ? 0 : 1;
  if (result === '1/2-1/2' || result === '½-½') return 0.5;
  return null;
}

function clockSeconds(value) {
  const parts = String(value || '').split(':').map(Number);
  if (!parts.length || parts.some((part) => !Number.isFinite(part) || part < 0)) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function baseClockSeconds(item) {
  const value = String(item?.review?.headers?.TimeControl || '');
  const base = Number(value.split('+')[0]);
  return Number.isFinite(base) && base >= 60 ? base : null;
}

function finalPieceCountFor(item) {
  const fen = String(item?.review?.finalFen || item?.review?.finalFEN || '').trim();
  if (!fen) return null;
  const placement = fen.split(/\s+/)[0];
  const pieces = (placement.match(/[pnbrqkPNBRQK]/g) || []).length;
  return pieces > 0 ? pieces : null;
}

function isChesscomProfileGame(item) {
  const review = item?.review || {};
  if (review.analysisSettings?.classifierProfile === 'chesscom') return true;
  if (review.classifierProfile === 'chesscom') return true;
  return (review.records || []).some((record) => record.classification?.profile === 'chesscom');
}

function winDropFor(record) {
  const direct = numberOrNull(record?.classification?.winDrop);
  if (direct !== null) return direct;
  const loss = numberOrNull(record?.classification?.loss);
  return loss === null ? null : loss * 100;
}

function profileLabelFor(record, index) {
  const centipawnLoss = numberOrNull(record?.classification?.centipawnLoss ?? record?.centipawnLoss);
  const ply = Number.isFinite(Number(record?.ply)) ? Number(record.ply) + 1 : index + 1;
  if (centipawnLoss !== null && ply <= CHESSCOM_BOOK.maxPly && centipawnLoss <= CHESSCOM_BOOK.maxCentipawnLoss) {
    return 'book';
  }
  if (centipawnLoss === null && record?.classification?.type === 'book') return 'book';
  const winDrop = winDropFor(record);
  if (winDrop !== null) {
    if (winDrop >= CHESSCOM_EDGES.blunder) return 'blunder';
    if (winDrop >= CHESSCOM_EDGES.mistake) return 'mistake';
    if (winDrop >= CHESSCOM_EDGES.inaccuracy) return 'inaccuracy';
  }
  const bestMoveUci = record?.classification?.bestMoveUci || record?.bestMoveUci;
  if (record?.uci && bestMoveUci) return record.uci === bestMoveUci ? 'best' : 'good';
  return record?.classification?.type || null;
}

function labelFor(record, index, useProfile) {
  return useProfile ? profileLabelFor(record, index) : (record?.classification?.type || null);
}

function isError(label) {
  return ERROR_TYPES.has(label);
}

function isCritical(record) {
  const before = numberOrNull(record?.classification?.beforeCp);
  const after = numberOrNull(record?.classification?.afterCp);
  return (before !== null && Math.abs(before) >= DNA_CONFIG.tactics.criticalCp)
    || (after !== null && Math.abs(after) >= DNA_CONFIG.tactics.criticalCp)
    || Boolean(record?.captured || record?.isCapture)
    || /[x+#]/.test(String(record?.san || ''));
}

function moveNumberFor(record) {
  const ply = Number(record?.ply);
  return Number.isFinite(ply) ? Math.floor(ply / 2) + 1 : null;
}

function evidenceFor(entry, game, note = '') {
  if (!entry) return null;
  return {
    gameKey: String(game.item?.id ?? game.item?.sourceKey ?? ''),
    ply: Number(entry.record?.ply),
    moveNumber: moveNumberFor(entry.record),
    san: entry.record?.san || '',
    label: entry.label || 'unclassified',
    winDrop: entry.winDrop === null ? null : Math.round(entry.winDrop * 10) / 10,
    clock: entry.clock === null ? null : Math.round(entry.clock),
    fen: entry.record?.prevFen || entry.record?.fen || null,
    date: game.dateLabel,
    opponent: game.opponent,
    playerColor: game.playerColor,
    result: game.result,
    ...(note ? { note } : {})
  };
}

function sortEvidence(items) {
  return items
    .filter(Boolean)
    .sort((left, right) => (right.winDrop ?? -1) - (left.winDrop ?? -1))
    .slice(0, 3);
}

function analyzeGame(item, playerColor, useProfile) {
  const allRecords = Array.isArray(item?.review?.records) ? item.review.records : [];
  const playerRecords = allRecords
    .filter((record) => record.color === playerColor)
    .slice()
    .sort((left, right) => Number(left.ply) - Number(right.ply));

  const base = baseClockSeconds(item);
  const finalPieceCount = finalPieceCountFor(item);
  const clocks = base ? parseClockComments(item.review?.pgn).map(clockSeconds) : [];
  // A clock stamp is only trustworthy when the PGN supplied one per reviewed
  // ply. A partial set would shift every later move onto the wrong clock.
  const clocksAligned = clocks.length > 0 && clocks.length === allRecords.length && clocks.every(Number.isFinite);

  const entries = playerRecords.map((record, index) => {
    const label = labelFor(record, index, useProfile);
    const winDrop = winDropFor(record);
    const sign = playerColor === 'w' ? 1 : -1;
    const beforeCp = numberOrNull(record?.classification?.beforeCp);
    const afterCp = numberOrNull(record?.classification?.afterCp);
    const playerBefore = beforeCp === null ? null : beforeCp * sign;
    const playerAfter = afterCp === null ? null : afterCp * sign;
    const clock = clocksAligned ? clocks[Number(record.ply)] : null;
    const pressure = clock !== null && clock <= base * DNA_CONFIG.clock.pressureShare;
    const bestMoveUci = record?.classification?.bestMoveUci || record?.bestMoveUci || null;
    const critical = isCritical(record);
    const evaluated = critical && Boolean(record?.uci && bestMoveUci);
    const success = evaluated && record.uci === bestMoveUci;
    return {
      record,
      label,
      winDrop,
      playerBefore,
      playerAfter,
      clock,
      pressure,
      critical,
      evaluated,
      success,
      error: isError(label),
      blunder: label === 'blunder'
    };
  });

  const openingEntries = entries.filter((entry) => Number(entry.record?.ply) < DNA_CONFIG.opening.plyLimit);
  const winningEntries = entries.filter((entry) =>
    (entry.playerBefore !== null && entry.playerBefore >= DNA_CONFIG.conversion.winningCp)
    || (entry.playerAfter !== null && entry.playerAfter >= DNA_CONFIG.conversion.winningCp));
  const criticalEntries = entries.filter((entry) => entry.evaluated);
  const clockEntries = entries.filter((entry) => entry.clock !== null);

  return {
    item,
    playerColor,
    date: dateValueFor(item),
    dateLabel: String(item?.review?.headers?.Date || '').trim() || null,
    opponent: opponentFor(item, playerColor),
    resultShare: resultShareFor(item, playerColor),
    result: String(item?.review?.headers?.Result || '').trim() || '*',
    finalPieceCount,
    isEndgame: finalPieceCount !== null && finalPieceCount <= DNA_CONFIG.conversion.endgameMaxPieces,
    entries,
    moves: entries.length,
    openingMoves: openingEntries.length,
    openingErrors: openingEntries.filter((entry) => entry.error).length,
    blunders: entries.filter((entry) => entry.blunder).length,
    criticalMoves: criticalEntries.length,
    criticalSuccess: criticalEntries.filter((entry) => entry.success).length,
    winningMoves: winningEntries.length,
    hadWinning: winningEntries.length > 0,
    clockMoves: clockEntries.length,
    pressureMoves: clockEntries.filter((entry) => entry.pressure).length,
    pressureErrors: clockEntries.filter((entry) => entry.pressure && entry.error).length,
    calmMoves: clockEntries.filter((entry) => !entry.pressure).length,
    calmErrors: clockEntries.filter((entry) => !entry.pressure && entry.error).length
  };
}

function blunderMetric(games) {
  const valid = games.filter((game) => game.moves > 0);
  const moves = valid.reduce((sum, game) => sum + game.moves, 0);
  const blunders = valid.reduce((sum, game) => sum + game.blunders, 0);
  const evidence = sortEvidence(valid.flatMap((game) => game.entries
    .filter((entry) => entry.blunder)
    .map((entry) => evidenceFor(entry, game))));
  return { games: valid.length, moves, value: moves ? (blunders / moves) * 100 : null, evidence, extra: { blunders } };
}

function openingMetric(games) {
  const valid = games.filter((game) => game.openingMoves > 0);
  const moves = valid.reduce((sum, game) => sum + game.openingMoves, 0);
  const errors = valid.reduce((sum, game) => sum + game.openingErrors, 0);
  const evidence = sortEvidence(valid.flatMap((game) => game.entries
    .filter((entry) => Number(entry.record?.ply) < DNA_CONFIG.opening.plyLimit && entry.error)
    .map((entry) => evidenceFor(entry, game))));
  return { games: valid.length, moves, value: moves ? (errors / moves) * 100 : null, evidence, extra: { errors } };
}

function clockMetric(games) {
  const valid = games.filter((game) => game.clockMoves > 0);
  const moves = valid.reduce((sum, game) => sum + game.clockMoves, 0);
  const pressureMoves = valid.reduce((sum, game) => sum + game.pressureMoves, 0);
  const pressureErrors = valid.reduce((sum, game) => sum + game.pressureErrors, 0);
  const calmMoves = valid.reduce((sum, game) => sum + game.calmMoves, 0);
  const calmErrors = valid.reduce((sum, game) => sum + game.calmErrors, 0);
  const enoughPressure = pressureMoves >= DNA_CONFIG.clock.minPressureMoves && calmMoves > 0;
  const value = enoughPressure
    ? (pressureErrors / pressureMoves) - (calmErrors / calmMoves)
    : null;
  const evidence = sortEvidence(valid.flatMap((game) => game.entries
    .filter((entry) => entry.pressure && entry.error)
    .map((entry) => evidenceFor(entry, game))));
  return {
    games: valid.length,
    moves,
    value,
    evidence,
    extra: { pressureMoves, pressureErrors, calmMoves, calmErrors }
  };
}

function tacticsMetric(games) {
  const valid = games.filter((game) => game.criticalMoves > 0);
  const moves = valid.reduce((sum, game) => sum + game.criticalMoves, 0);
  const successes = valid.reduce((sum, game) => sum + game.criticalSuccess, 0);
  const evidence = sortEvidence(valid.flatMap((game) => game.entries
    .filter((entry) => entry.evaluated && !entry.success)
    .map((entry) => evidenceFor(entry, game))));
  return { games: valid.length, moves, value: moves ? successes / moves : null, evidence, extra: { successes } };
}

function conversionMetric(games) {
  const valid = games.filter((game) => game.hadWinning && game.resultShare !== null);
  const moves = valid.reduce((sum, game) => sum + game.winningMoves, 0);
  const wins = valid.filter((game) => game.resultShare === 1).length;
  const draws = valid.filter((game) => game.resultShare === 0.5).length;
  const losses = valid.filter((game) => game.resultShare === 0).length;
  const winShare = valid.length ? (wins + draws * 0.5) / valid.length : null;
  const evidenceForGames = (selected) => selected
    .filter((game) => game.resultShare < 1)
    .map((game) => {
      const peak = game.entries
        .filter((entry) => entry.playerBefore !== null || entry.playerAfter !== null)
        .sort((left, right) =>
          Math.max(right.playerBefore ?? -Infinity, right.playerAfter ?? -Infinity)
          - Math.max(left.playerBefore ?? -Infinity, left.playerAfter ?? -Infinity))[0];
      return evidenceFor(peak, game, `Winning position finished ${game.result}.`);
    })
    .filter(Boolean)
    .sort((left, right) => (right.winDrop ?? -1) - (left.winDrop ?? -1))
    .slice(0, 3);

  const withFinalFen = games.filter((game) => game.finalPieceCount !== null);
  const endgameValid = valid.filter((game) => game.isEndgame);
  const endgameWins = endgameValid.filter((game) => game.resultShare === 1).length;
  const endgameDraws = endgameValid.filter((game) => game.resultShare === 0.5).length;
  const endgameLosses = endgameValid.filter((game) => game.resultShare === 0).length;
  const endgameMoves = endgameValid.reduce((sum, game) => sum + game.winningMoves, 0);
  const endgameWinShare = endgameValid.length
    ? (endgameWins + endgameDraws * 0.5) / endgameValid.length
    : null;

  return {
    games: valid.length,
    moves,
    value: winShare,
    evidence: evidenceForGames(valid),
    extra: {
      wins,
      draws,
      losses,
      endgame: {
        available: withFinalFen.length > 0,
        coveredGames: withFinalFen.length,
        games: endgameValid.length,
        moves: endgameMoves,
        value: endgameWinShare,
        wins: endgameWins,
        draws: endgameDraws,
        losses: endgameLosses,
        evidence: evidenceForGames(endgameValid)
      }
    }
  };
}

const DIMENSION_DEFS = Object.freeze([
  {
    id: 'clock',
    label: 'Clock',
    metric: clockMetric,
    direction: 'lower',
    bands: DNA_CONFIG.clock.errorGap,
    caveats: [
      'Pressure means 20% or less of the base time control; increment and move time are not modelled.',
      'Only games with one valid clock stamp per reviewed ply are used, so a partial PGN cannot shift clocks onto the wrong moves.',
      `At least ${DNA_CONFIG.clock.minPressureMoves} low-clock moves and some normal-clock moves are needed before a gap is reported.`
    ]
  },
  {
    id: 'blunders',
    label: 'Blunders',
    metric: blunderMetric,
    direction: 'lower',
    bands: DNA_CONFIG.blunders.per100,
    caveats: [
      'Counts only blunder labels, not mistakes, inaccuracies or missed wins.',
      'A stored label can be wrong; this dimension does not re-run an engine.',
      'A blunder in an already-lost position and a blunder in a winning position count equally.'
    ]
  },
  {
    id: 'opening',
    label: 'Opening',
    metric: openingMetric,
    direction: 'lower',
    bands: DNA_CONFIG.opening.errorPer100,
    caveats: [
      `Opening means the first ${DNA_CONFIG.opening.plyLimit} plies (ten moves per side); no opening name or book map is stored.`,
      'Counts all error labels, including inaccuracies, against opening moves.',
      'A sharp opening played well can score worse than a quiet opening played loosely.'
    ]
  },
  {
    id: 'tactics',
    label: 'Tactics',
    metric: tacticsMetric,
    direction: 'higher',
    bands: DNA_CONFIG.tactics.successShare,
    caveats: [
      `Critical means an evaluation of at least ${DNA_CONFIG.tactics.criticalCp} cp, a capture, a check, or a mate.`,
      'Success means the played UCI move equals the stored engine best move; no motif, fork, pin or skewer detection exists.',
      'A position can be critical for positional reasons that this measure treats as a tactical miss.',
      'Puzzle practice is tracked separately and never affects DNA scores.'
    ]
  },
  {
    id: 'conversion',
    label: 'Conversion',
    metric: conversionMetric,
    direction: 'higher',
    bands: DNA_CONFIG.conversion.winShare,
    caveats: [
      `Winning means at least +${DNA_CONFIG.conversion.winningCp} cp for the player at some point in the game.`,
      'Win share uses the PGN result; draws count as half a win.',
      'A game that was never winning is excluded, including a comeback win from a worse position.'
    ]
  }
]);

function detailFor(definition, metric) {
  const { extra } = metric;
  switch (definition.id) {
    case 'clock':
      if (metric.value === null) {
        return `Clock data covers ${metric.moves} move${metric.moves === 1 ? '' : 's'}, but there are only ${extra.pressureMoves} low-clock move${extra.pressureMoves === 1 ? '' : 's'} and ${extra.calmMoves} normal-clock move${extra.calmMoves === 1 ? '' : 's'}.`;
      }
      return `Error rate is ${(extra.pressureErrors / Math.max(1, extra.pressureMoves) * 100).toFixed(1)}% under pressure versus ${(extra.calmErrors / Math.max(1, extra.calmMoves) * 100).toFixed(1)}% with time: a ${(metric.value * 100).toFixed(1)} point gap.`;
    case 'blunders':
      return `${extra.blunders} blunder${extra.blunders === 1 ? '' : 's'} in ${metric.moves} moves (${metric.value === null ? '—' : metric.value.toFixed(1)} per 100).`;
    case 'opening':
      return `${extra.errors} error${extra.errors === 1 ? '' : 's'} in ${metric.moves} opening moves (${metric.value === null ? '—' : metric.value.toFixed(1)} per 100).`;
    case 'tactics':
      return `${extra.successes} of ${metric.moves} critical moves matched the stored best move (${metric.value === null ? '—' : `${(metric.value * 100).toFixed(1)}%`}).`;
    case 'conversion':
      return `${extra.wins} win${extra.wins === 1 ? '' : 's'}, ${extra.draws} draw${extra.draws === 1 ? '' : 's'} and ${extra.losses} loss${extra.losses === 1 ? '' : 'es'} after reaching a winning evaluation.`;
    default:
      return '';
  }
}

function sourceCaveat(labelSource) {
  return labelSource === 'chesscom-profile'
    ? 'Labels come only from games reviewed with the Chess.com profile, recomputed with its 4/6/14 win%-drop ladder. No stored labels from other games are mixed in.'
    : 'Labels come only from stored classifications in games reviewed without the Chess.com profile. Profile-labelled games are excluded rather than averaged in.';
}

function endgameSubMeasure(definition, endgame, labelSource) {
  const { games: minGames, moves: minMoves } = DNA_CONFIG.minimums;
  const enough = endgame.games >= minGames && endgame.moves >= minMoves && endgame.value !== null;
  const score = enough ? scoreHigher(endgame.value, definition.bands) : null;
  const band = enough ? bandHigher(endgame.value, definition.bands) : 'insufficient';
  const result = endgame.value === null
    ? 'No game both reached +200 cp and ended with a usable result in an endgame position.'
    : `${endgame.wins} win${endgame.wins === 1 ? '' : 's'}, ${endgame.draws} draw${endgame.draws === 1 ? '' : 's'} and ${endgame.losses} loss${endgame.losses === 1 ? '' : 'es'} in ${endgame.games} endgame game${endgame.games === 1 ? '' : 's'} (${(endgame.value * 100).toFixed(1)}% win share).`;
  return {
    id: 'endgame',
    label: 'Endgame conversion',
    score,
    band,
    sample: { games: endgame.games, moves: endgame.moves },
    confidence: enough ? confidenceFor(endgame.games, endgame.moves) : 'low',
    source: 'local',
    labelSource,
    evidence: endgame.evidence,
    caveats: [
      `Endgame means the final FEN has at most ${DNA_CONFIG.conversion.endgameMaxPieces} pieces; this is a final-position proxy, not a move-by-move phase label.`,
      `Final FEN piece count was available for ${endgame.coveredGames} selected game${endgame.coveredGames === 1 ? '' : 's'}; games without one are excluded from this sub-measure.`,
      'This sub-measure uses the same win-share result rule as the conversion dimension.'
    ],
    detail: result
  };
}

function makeDimension(definition, metric, { labelSource, minGames = DNA_CONFIG.minimums.games, minMoves = DNA_CONFIG.minimums.moves } = {}) {
  const enough = metric.games >= minGames && metric.moves >= minMoves && metric.value !== null;
  const score = enough
    ? (definition.direction === 'lower' ? scoreLower(metric.value, definition.bands) : scoreHigher(metric.value, definition.bands))
    : null;
  const band = enough
    ? (definition.direction === 'lower' ? bandLower(metric.value, definition.bands) : bandHigher(metric.value, definition.bands))
    : 'insufficient';
  const caveats = [...definition.caveats];
  let subMeasures;
  if (definition.id === 'conversion') {
    const endgame = metric.extra.endgame;
    caveats.push(endgame.available
      ? 'Conversion caveat: win share after reaching +200 cp; not an endgame measure. The endgame sub-measure below uses final FEN piece count.'
      : 'Conversion caveat: win share after reaching +200 cp; not an endgame measure. Final FEN piece count is not available, so no endgame-only sub-measure is reported.');
    if (endgame.available) subMeasures = [endgameSubMeasure(definition, endgame, labelSource)];
  }
  caveats.push(sourceCaveat(labelSource));
  return {
    id: definition.id,
    label: definition.label,
    score,
    band,
    sample: { games: metric.games, moves: metric.moves },
    confidence: enough ? confidenceFor(metric.games, metric.moves) : 'low',
    source: 'local',
    labelSource,
    evidence: metric.evidence.slice(0, 3),
    caveats,
    detail: detailFor(definition, metric),
    ...(subMeasures ? { subMeasures } : {})
  };
}

function trendFor(definition, games, labelSource) {
  const dated = games
    .filter((game) => game.date !== null)
    .slice()
    .sort((left, right) => right.date - left.date);
  const recent = dated.slice(0, DNA_CONFIG.trend.recentGames);
  const rest = dated.slice(DNA_CONFIG.trend.recentGames);
  if (recent.length < DNA_CONFIG.trend.minGamesPerSide || rest.length < DNA_CONFIG.trend.minGamesPerSide) {
    return {
      comparable: false,
      note: `A trend needs at least ${DNA_CONFIG.trend.minGamesPerSide} dated games in each window; this report has ${recent.length} recent and ${rest.length} earlier.`
    };
  }
  const recentMetric = definition.metric(recent);
  const restMetric = definition.metric(rest);
  const recentDimension = makeDimension(definition, recentMetric, {
    labelSource,
    minGames: DNA_CONFIG.trend.minGamesPerSide,
    minMoves: 1
  });
  const restDimension = makeDimension(definition, restMetric, {
    labelSource,
    minGames: DNA_CONFIG.trend.minGamesPerSide,
    minMoves: 1
  });
  if (recentDimension.score === null || restDimension.score === null) {
    return {
      comparable: false,
      note: 'The recent or earlier window does not have a score for this dimension yet.'
    };
  }
  return {
    comparable: true,
    delta: recentDimension.score - restDimension.score,
    recent: {
      games: recentDimension.sample.games,
      moves: recentDimension.sample.moves,
      score: recentDimension.score
    },
    rest: {
      games: restDimension.sample.games,
      moves: restDimension.sample.moves,
      score: restDimension.score
    },
    note: `Last ${recent.length} dated games versus the ${rest.length} before them; positive means the recent window scored higher.`
  };
}

function controlFor(item) {
  const [base, increment = '0'] = String(item?.review?.headers?.TimeControl || '').split('+');
  const seconds = Number(base) + Number(increment) * 40;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds < 180 ? 'Bullet' : seconds < 600 ? 'Blitz' : seconds < 1800 ? 'Rapid' : 'Classical';
}

function commonControlFor(library) {
  const controls = library.map(controlFor).filter(Boolean);
  return [...new Set(controls)].sort((a, b) =>
    controls.filter((control) => control === b).length - controls.filter((control) => control === a).length)[0] || null;
}

export function buildDnaReport(library = []) {
  const identified = library.flatMap((item) => {
    const playerColor = identityFor(item);
    return playerColor ? [{ item, playerColor }] : [];
  });
  const profileGames = identified.filter((game) => isChesscomProfileGame(game.item));
  const storedGames = identified.filter((game) => !isChesscomProfileGame(game.item));
  const profileMoves = profileGames.reduce((sum, game) => sum + (game.item.review?.records || []).filter((record) => record.color === game.playerColor).length, 0);
  const profileReady = profileGames.length >= DNA_CONFIG.minimums.games && profileMoves >= DNA_CONFIG.minimums.moves;
  const selectedGames = profileReady
    ? profileGames
    : (storedGames.length ? storedGames : profileGames);
  const labelSource = profileReady || (!storedGames.length && profileGames.length)
    ? 'chesscom-profile'
    : 'stored-classification';
  const useProfileLabels = labelSource === 'chesscom-profile';
  const analyzed = selectedGames.map(({ item, playerColor }) => analyzeGame(item, playerColor, useProfileLabels));

  const dimensions = DIMENSION_DEFS.map((definition) => {
    const metric = definition.metric(analyzed);
    const dimension = makeDimension(definition, metric, { labelSource });
    dimension.trend = trendFor(definition, analyzed, labelSource);
    return dimension;
  }).sort((left, right) => {
    if (left.score === null && right.score === null) return 0;
    if (left.score === null) return 1;
    if (right.score === null) return -1;
    return left.score - right.score;
  });

  const sources = [...new Set(library.map((item) => item.importSource).filter(Boolean))]
    .map((source) => source === 'chesscom' ? 'Chess.com' : 'Lichess');

  return {
    games: library.length,
    identifiedGames: identified.length,
    scoredGames: analyzed.length,
    labelSource,
    sources,
    commonControl: commonControlFor(library),
    dimensions
  };
}

export { BAND_LABELS, CHESSCOM_EDGES, CHESSCOM_BOOK };
