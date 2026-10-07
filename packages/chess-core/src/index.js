const { Chess } = require('chess.js');

const WIN_COEFFICIENT = 0.00368208;
const MAX_CLASSIFICATION_CPL = 1000;
const CLASSIFICATION_THRESHOLDS = Object.freeze({
  bookMaxPly: 10,
  bookMaxCentipawnLoss: 20,
  excellentCentipawnLoss: 10,
  goodCentipawnLoss: 30,
  inaccuracyCentipawnLoss: 100,
  mistakeCentipawnLoss: 250,
  blunderWinningPositionCp: 200,
  blunderAfterMoveCp: 50,
  onlyMoveAlternativeGapCp: 100,
  greatAlternativeGapCp: 50,
  criticalPositionCp: 250
});
const BOOK_LINES = [
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'],
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7'],
  ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6'],
  ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4', 'e6', 'e3', 'c5', 'c3']
];

const OPENING_BOOK = [
  ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4', 'Giuoco Piano'],
  ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4 Bc5', 'Giuoco Piano'],
  ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4 Nf6', 'Two Knights Defence'],
  ['Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5', 'Spanish Opening'],
  ['Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6', 'Morphy Defence'],
  ['Sicilian Defence', 'e4 c5', 'Sicilian Defence'],
  ['Sicilian Defence', 'e4 c5 Nf3 d6 d4 cxd4', 'Open Sicilian'],
  ['Sicilian Defence', 'e4 c5 Nf3 Nc6 d4 cxd4', 'Open Sicilian'],
  ['French Defence', 'e4 e6', 'French Defence'],
  ['French Defence', 'e4 e6 d4 d5 Nc3', 'Classical Variation'],
  ['Caro-Kann Defence', 'e4 c6 d4 d5', 'Caro-Kann Defence'],
  ['Scandinavian Defence', 'e4 d5 exd5 Qxd5', 'Scandinavian Defence'],
  ['Queen’s Gambit', 'd4 d5 c4', 'Queen’s Gambit'],
  ['Queen’s Gambit Declined', 'd4 d5 c4 e6 Nc3 Nf6', 'Queen’s Gambit Declined'],
  ['Slav Defence', 'd4 d5 c4 c6', 'Slav Defence'],
  ['King’s Indian Defence', 'd4 Nf6 c4 g6 Nc3 Bg7', 'King’s Indian Defence'],
  ['Grünfeld Defence', 'd4 Nf6 c4 g6 Nc3 d5', 'Grünfeld Defence'],
  ['Nimzo-Indian Defence', 'd4 Nf6 c4 e6 Nc3 Bb4', 'Nimzo-Indian Defence'],
  ['Queen’s Indian Defence', 'd4 Nf6 c4 e6 Nf3 b6', 'Queen’s Indian Defence'],
  ['English Opening', 'c4 e5 Nc3 Nf6', 'English Opening'],
  ['Réti Opening', 'Nf3 d5 c4', 'Réti Opening'],
  ['London System', 'd4 d5 Nf3 Nf6 Bf4', 'London System'],
  ['London System', 'd4 d5 Nf3 Nf6 Bf4 e6 e3 c5 c3', 'London Pyramid'],
  ['Pirc Defence', 'e4 d6 d4 Nf6 Nc3 g6', 'Pirc Defence'],
  ['Modern Defence', 'e4 g6 d4 Bg7', 'Modern Defence'],
  ['Benoni Defence', 'd4 Nf6 c4 c5 d5', 'Benoni Defence']
];

const normalizeSan = (san) => String(san || '').replace(/[+#?!]+/g, '').trim();

function isRapidTimeControl(timeControl) {
  const match = String(timeControl || '').trim().match(/^(\d+)(?:\+(\d+))?$/);
  if (!match) return false;
  const estimatedSeconds = Number(match[1]) + 40 * Number(match[2] || 0);
  return estimatedSeconds >= 480 && estimatedSeconds < 1500;
}

function stripPgnBraceComments(pgn) {
  let result = '';
  let inComment = false;
  let inLineComment = false;
  let inQuotedString = false;
  let escaped = false;

  for (const character of String(pgn || '')) {
    if (inComment) {
      if (character === '}') inComment = false;
      else if (character === '\n' || character === '\r') result += character;
      continue;
    }

    if (inLineComment) {
      if (character === '\n' || character === '\r') {
        inLineComment = false;
        result += character;
      }
      continue;
    }

    if (character === '"' && !escaped) inQuotedString = !inQuotedString;
    if (character === '{' && !inQuotedString) {
      inComment = true;
      continue;
    }
    if (character === ';' && !inQuotedString) {
      inLineComment = true;
      escaped = false;
      continue;
    }
    result += character;
    escaped = character === '\\' && !escaped;
    if (character !== '\\') escaped = false;
  }

  return result;
}

function performanceRatingFromResult(opponentRating, result, color) {
  const rating = Number(opponentRating);
  if (!Number.isFinite(rating) || rating <= 0 || !['w', 'b'].includes(color)) return null;

  let whiteScore;
  switch (String(result || '').trim()) {
    case '1-0': whiteScore = 1; break;
    case '0-1': whiteScore = 0; break;
    case '1/2-1/2':
    case '½-½': whiteScore = 0.5; break;
    default: return null;
  }
  const score = color === 'w' ? whiteScore : 1 - whiteScore;
  // The FIDE dp table maps 0%, 50%, and 100% to -800, 0, and +800.
  const adjustment = score === 1 ? 800 : score === 0.5 ? 0 : -800;
  return {
    rating: Math.round(rating + adjustment),
    opponentRating: rating,
    score,
    adjustment
  };
}

// Figurine pieces normalize to uppercase SAN letters: chess.js rejects lowercase
// piece letters (e.g. "nc6"), and SAN is color-agnostic.
const FIGURINE_TO_ASCII = Object.freeze({
  '♔': 'K',
  '♕': 'Q',
  '♖': 'R',
  '♗': 'B',
  '♘': 'N',
  '♙': 'P',
  '♚': 'K',
  '♛': 'Q',
  '♜': 'R',
  '♝': 'B',
  '♞': 'N',
  '♟': 'P'
});

function replayPgn(pgn) {
  const game = new Chess();
  const sanitizedPgn = stripPgnBraceComments(pgn)
    .replace(/[♔-♟]/g, (piece) => FIGURINE_TO_ASCII[piece])
    .replace(/\b0-0-0\b/g, 'O-O-O')
    .replace(/\b0-0\b/g, 'O-O');
  game.loadPgn(sanitizedPgn);
  const history = game.history({ verbose: true });
  const startingFen = game.header().FEN || undefined;
  const replay = new Chess(startingFen);
  const records = history.map((move, ply) => {
    const prevFen = replay.fen();
    const played = replay.move(move);
    const [, turn, , , , fullmove] = prevFen.split(' ');
    return {
      ply,
      moveNumber: Number(fullmove) || 1,
      color: move.color || turn,
      san: played.san,
      uci: played.lan,
      prevFen,
      fen: replay.fen()
    };
  });
  return { headers: game.header(), finalFen: game.fen(), records };
}

function normalizeScoreToWhite(evaluation, fen) {
  if (Number.isFinite(evaluation?.rawCp)) return evaluation.rawCp;
  const score = String(evaluation?.score || '').trim();
  const mate = score.match(/^([+-]?)#?M\s*(-?\d+)$/i) || score.match(/^mate\s+([+-]?\d+)$/i);
  let cp = Number.parseFloat(score) * 100;
  if (mate) {
    const sign = mate.length === 3 ? (mate[1] === '-' ? -1 : 1) : (Number(mate[1]) < 0 ? -1 : 1);
    const distance = Math.abs(Number(mate.length === 3 ? mate[2] : mate[1]));
    cp = sign * (10000 - distance * 100);
  }
  return fen.includes(' b ') ? -cp : cp;
}

function expectedScore(whiteCp, color) {
  const white = 1 / (1 + Math.exp(-WIN_COEFFICIENT * whiteCp));
  return color === 'w' ? white : 1 - white;
}

function moveAccuracy(winChanceLoss) {
  if (!Number.isFinite(winChanceLoss) || winChanceLoss <= 0) return 100;
  const accuracy = 103.1668 * Math.exp(-0.06531 * winChanceLoss) - 3.1669;
  return Math.max(0, Math.min(100, accuracy));
}

function cplMoveAccuracy(centipawnLoss) {
  if (!Number.isFinite(Number(centipawnLoss)) || Number(centipawnLoss) <= 0) return 100;
  const cpl = Number(centipawnLoss);
  // Lichess's decay curve takes win-percentage points, not centipawns; estimate that loss from an equal position.
  const winPercentLoss = 50 - 100 / (1 + Math.exp(WIN_COEFFICIENT * cpl));
  const accuracy = 103.1668 * Math.exp(-0.04354 * winPercentLoss) - 3.1669;
  return Math.max(0, Math.min(100, accuracy));
}

function summarizeAccuracy(moves) {
  if (!moves.length) return 100;
  const exponent = -0.6;
  const scores = moves.map((move) => {
    const score = Math.max(0.01, Number(move.accuracy ?? 100));
    // A calibrated floor keeps one decisive swing from dominating the game score.
    return Number(move.loss) >= 0.5 ? Math.max(60, score) : score;
  });
  const powerMean = scores.reduce((sum, score) => sum + score ** exponent, 0) / scores.length;
  return Number(Math.max(0, Math.min(100, powerMean ** (1 / exponent))).toFixed(1));
}

function lichessWinPercent(centipawns) {
  return 100 / (1 + Math.exp(-WIN_COEFFICIENT * centipawns));
}

function lichessMoveAccuracy(winPercentLoss, { uncertaintyBonus = true } = {}) {
  if (!Number.isFinite(winPercentLoss) || winPercentLoss <= 0) return 100;
  const bonus = uncertaintyBonus ? 1 : 0;
  const score = 103.1668100711649 * Math.exp(-0.04354415386753951 * winPercentLoss) - 3.166924740191411 + bonus;
  return Math.max(0, Math.min(100, score));
}

// Accuracy follows the published Lichess description: https://lichess.org/page/accuracy
function lichessGameAccuracy(records, color, { excludeBookMoves = false, uncertaintyBonus = true } = {}) {
  if (!Array.isArray(records) || !['w', 'b'].includes(color)) return 100;
  const moves = records.map((record) => ({
    color: record.color,
    book: record.classification?.type === 'book' || record.book === true,
    beforeCp: Number(record.classification?.beforeCp ?? record.beforeCp),
    afterCp: Number(record.classification?.afterCp ?? record.afterCp)
  })).filter((move) => Number.isFinite(move.beforeCp) && Number.isFinite(move.afterCp));
  if (!moves.length) return 100;

  const winPercents = [lichessWinPercent(0), ...moves.map((move) => lichessWinPercent(move.afterCp))];
  const windowSize = Math.max(2, Math.min(8, Math.floor(moves.length / 10)));
  const prefixWindows = Math.max(0, Math.min(windowSize, winPercents.length) - 2);
  const windows = Array.from({ length: prefixWindows }, () => winPercents.slice(0, windowSize));
  for (let start = 0; start + windowSize <= winPercents.length; start += 1) {
    windows.push(winPercents.slice(start, start + windowSize));
  }
  const volatilityWeights = windows.map((window) => {
    const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
    const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / window.length;
    return Math.max(0.5, Math.min(12, Math.sqrt(variance)));
  });

  const sign = color === 'w' ? 1 : -1;
  const moveColor = color;
  const qualities = moves.flatMap((move, index) => {
    if (move.color !== moveColor || (excludeBookMoves && move.book)) return [];
    const before = lichessWinPercent(move.beforeCp * sign);
    const after = lichessWinPercent(move.afterCp * sign);
    return [{ score: lichessMoveAccuracy(before - after, { uncertaintyBonus }), weight: volatilityWeights[index] }];
  });
  if (!qualities.length) return 100;

  const weightTotal = qualities.reduce((sum, item) => sum + item.weight, 0);
  const weightedMean = qualities.reduce((sum, item) => sum + item.score * item.weight, 0) / weightTotal;
  const harmonicMean = qualities.some((item) => item.score === 0)
    ? 0
    : qualities.length / qualities.reduce((sum, item) => sum + 1 / item.score, 0);
  return Number(Math.max(0, Math.min(100, (weightedMean + harmonicMean) / 2)).toFixed(1));
}

function summarizeCplAccuracy(moves) {
  const scores = moves
    .filter((move) => move.type !== 'book')
    .map((move) => Number(move.cplAccuracy))
    .filter(Number.isFinite);
  if (!scores.length) return 100;
  return Number((scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1));
}

// Chess.com does not publish this formula; these reference points are calibrated estimates.
function estimateGameRating(accuracy, opponentAccuracy, playerRating, opponentRating) {
  const ratings = [playerRating, opponentRating].map(Number).filter((rating) => Number.isFinite(rating) && rating > 0);
  const referenceRating = ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : 1200;
  const score = Number.isFinite(Number(accuracy)) ? Number(accuracy) : 70;
  const opposingScore = Number.isFinite(Number(opponentAccuracy)) ? Number(opponentAccuracy) : score;
  const averageScore = (score + opposingScore) / 2;
  const sharedEstimate = referenceRating + 537.5 + (averageScore - 82.9) * 14;
  const relativeEstimate = 100 * Math.tanh((score - opposingScore) / 3.2);
  const estimate = sharedEstimate + relativeEstimate;
  return Math.max(100, Math.min(3000, Math.round(estimate / 100) * 100));
}

function isBookMove(records, index, centipawnLoss) {
  const san = records[index]?.san || '';
  const normalized = normalizeSan(san);
  if (!normalized || index >= CLASSIFICATION_THRESHOLDS.bookMaxPly || centipawnLoss > CLASSIFICATION_THRESHOLDS.bookMaxCentipawnLoss) return false;

  const played = records.slice(0, index + 1).map((record) => normalizeSan(record.san));
  const knownTheory = [
    ...BOOK_LINES,
    ...OPENING_BOOK.map(([, moves]) => moves.split(/\s+/))
  ];
  return knownTheory.some((line) => line.length >= played.length &&
    line.slice(0, played.length).every((move, moveIndex) => move === played[moveIndex]));
}

function shouldRecheckMove(classification) {
  const type = classification?.type;
  const loss = Number(classification?.loss || 0);
  const centipawnLoss = Number(classification?.centipawnLoss || 0);
  const nearBoundary = loss > 0.01 && [0.01, 0.05, 0.09, 0.30].some((boundary) => Math.abs(loss - boundary) <= 0.015);
  return ['miss', 'mistake', 'blunder', 'great', 'only-move'].includes(type) || loss >= 0.05 || centipawnLoss >= 150 || nearBoundary;
}

function classifyMove(record, index, records, before, after) {
  const beforeCp = normalizeScoreToWhite(before, record.prevFen);
  const afterCp = normalizeScoreToWhite(after, record.fen);
  const loss = Math.max(0, expectedScore(beforeCp, record.color) - expectedScore(afterCp, record.color));
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  const centipawnLoss = Math.min(MAX_CLASSIFICATION_CPL, Math.max(0, beforePlayerCp - afterPlayerCp));
  const top = record.uci === before.bestMoveUci;
  const book = isBookMove(records, index, centipawnLoss);
  const critical = Math.abs(beforeCp) >= CLASSIFICATION_THRESHOLDS.criticalPositionCp || Math.abs(afterCp) >= CLASSIFICATION_THRESHOLDS.criticalPositionCp || Boolean(record.captured) || /[x+#]/.test(record.san || '');

  const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
  const alternativeGaps = alternatives
    .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
    .map((alternative) => Math.max(0, beforePlayerCp - (record.color === 'w' ? alternative.rawCp : -alternative.rawCp)));
  let legalMoveCount = null;
  try { legalMoveCount = new Chess(record.prevFen).moves().length; } catch (_error) { /* Test and legacy records may not contain a valid FEN. */ }
  const neededPvCount = legalMoveCount === null ? 3 : Math.min(3, legalMoveCount);
  const completeAlternativeSet = alternatives.length >= neededPvCount && alternativeGaps.length >= Math.max(0, neededPvCount - 1);
  const onlyMove = top && centipawnLoss === 0 && (legalMoveCount === 1 || completeAlternativeSet && alternativeGaps.every((gap) => gap >= CLASSIFICATION_THRESHOLDS.onlyMoveAlternativeGapCp));
  const difficultBest = top && critical && centipawnLoss <= CLASSIFICATION_THRESHOLDS.goodCentipawnLoss && completeAlternativeSet &&
    Math.min(...alternativeGaps) >= CLASSIFICATION_THRESHOLDS.greatAlternativeGapCp && !onlyMove;
  const winningSwing = beforePlayerCp >= CLASSIFICATION_THRESHOLDS.blunderWinningPositionCp && afterPlayerCp <= CLASSIFICATION_THRESHOLDS.blunderAfterMoveCp;
  const type = book ? 'book'
    : onlyMove ? 'only-move'
      : difficultBest ? 'great'
        : top ? 'best'
          : winningSwing || centipawnLoss > CLASSIFICATION_THRESHOLDS.mistakeCentipawnLoss ? 'blunder'
            : centipawnLoss > CLASSIFICATION_THRESHOLDS.inaccuracyCentipawnLoss ? 'mistake'
              : centipawnLoss > CLASSIFICATION_THRESHOLDS.goodCentipawnLoss ? 'inaccuracy'
                : centipawnLoss > CLASSIFICATION_THRESHOLDS.excellentCentipawnLoss ? 'good'
                  : 'excellent';
  return {
    type,
    loss,
    winDrop: loss * 100,
    centipawnLoss,
    ...(alternativeGaps.length ? { alternativeGapCp: Math.min(...alternativeGaps) } : {}),
    accuracy: lichessMoveAccuracy(loss * 100),
    beforeCp,
    afterCp,
    bestMove: before.bestMove,
    bestMoveUci: before.bestMoveUci
  };
}

const GAME_LEVEL_CALIBRATIONS = Object.freeze({
  chesscom: require('../rating-calibration-chesscom.json'),
  lichess: require('../rating-calibration-lichess.json')
});

function getGameLevelCalibration(platform) {
  const normalized = String(platform || '').trim().toLowerCase();
  if (normalized === 'chess.com' || normalized === 'chesscom') return GAME_LEVEL_CALIBRATIONS.chesscom;
  if (normalized === 'lichess' || normalized === 'lichess.org') return GAME_LEVEL_CALIBRATIONS.lichess;
  return null;
}

function interpolateGameLevel(rawEstimate, calibration) {
  const value = Number(rawEstimate);
  const knots = calibration?.knots;
  if (!Number.isFinite(value) || !Array.isArray(knots) || knots.length < 2) return null;
  const points = knots
    .map((knot) => ({ input: Number(knot.input), estimate: Number(knot.estimate) }))
    .filter((knot) => Number.isFinite(knot.input) && Number.isFinite(knot.estimate))
    .sort((left, right) => left.input - right.input);
  if (points.length < 2) return null;
  if (value <= points[0].input) return points[0].estimate;
  const last = points[points.length - 1];
  if (value >= last.input) return last.estimate;
  for (let index = 1; index < points.length; index += 1) {
    const right = points[index];
    if (value > right.input) continue;
    const left = points[index - 1];
    const proportion = (value - left.input) / (right.input - left.input);
    return left.estimate + proportion * (right.estimate - left.estimate);
  }
  return last.estimate;
}

module.exports = {
  BOOK_LINES,
  CLASSIFICATION_THRESHOLDS,
  OPENING_BOOK,
  classifyMove,
  cplMoveAccuracy,
  estimateGameRating,
  expectedScore,
  getGameLevelCalibration,
  interpolateGameLevel,
  isBookMove,
  isRapidTimeControl,
  lichessGameAccuracy,
  lichessMoveAccuracy,
  moveAccuracy,
  normalizeSan,
  normalizeScoreToWhite,
  performanceRatingFromResult,
  replayPgn,
  shouldRecheckMove,
  stripPgnBraceComments,
  summarizeAccuracy,
  summarizeCplAccuracy
};
