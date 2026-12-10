const { Chess } = require('chess.js');
const { CLASSIFICATION_NAGS, DEFAULT_LINE_WIDTH, toAnnotatedPgn } = require('./pgn');
const {
  DEFAULT_PROFILE,
  PROFILES,
  WINTRCHESS_CENTIPAWNS_GRADIENT,
  profileLabel,
  resolveProfile,
  wintrchessExpectedPoints,
  wintrchessPointLoss
} = require('./profiles');

const WIN_COEFFICIENT = 0.00368208;
const MAX_CLASSIFICATION_CPL = 1000;
// Move classification uses mover-perspective centipawn loss (cpl).
// Units: all thresholds in centipawns from the mover's perspective.
// Perspective: White mover = beforeCp - afterCp (White-oriented).
//              Black mover = afterCp - beforeCp (White-oriented flipped).
// Mate: handled via normalizeScoreToWhite (engine path) and string path.
// The decision tree immediately above classifyMove is the authoritative
// description of every threshold used here.
// BRILLIANT_CONFIG is deliberately one object: every rule, margin and cap for
// the Brilliant class lives here. UNCALIBRATED means provisional, not tuned
// against a labelled corpus.
const BRILLIANT_CONFIG = Object.freeze({
  // A real sacrifice must leave the mover at least this far behind in net
  // material after the opponent's engine-best reply and every recapture on the
  // move's target square. 100 = one pawn on the conventional PIECE_VALUES scale.
  minimumSacrificeCp: 100,
  // The played move need not be rank 1, but it must be within this
  // win-probability gap of the engine's best line (0.05 = five percentage
  // points). MultiPV-provided alternatives are required for this comparison.
  maxWinProbabilityGap: 0.05,
  // Brilliants may be within this centipawn loss of the engine's top line. This
  // keeps a sound near-best sacrifice (for example 11.Nxc7+ at depth 18) from
  // disappearing on a small search wobble while still excluding careless play.
  maxCentipawnLoss: 60,
  // Brilliant is not a label for a position that was already decisively won
  // before the move. This is the mover-perspective win% ceiling before the move.
  maxWinPercentBefore: 0.90,
  // The sacrifice must still leave the mover clearly winning afterwards. This
  // is the mover-perspective win% floor after the move.
  minWinPercentAfter: 0.70,
  // Keep the badge special: at most this many Brilliant moves per game. Extra
  // candidates fall back to their pre-Brilliant (base) label.
  maxPerGame: 2,
  // A MultiPV-3 search supplies rank 1 plus two alternatives. Require at least
  // two lines so the soundness margin is actually observed rather than assumed.
  minMultiPvLines: 2,
  // Bound the recapture walk (protects against pathological positions).
  maxCaptureSequencePlies: 8
});

// Stability settings are separate from Brilliant's membership rule: they decide
// which otherwise-valid label survives search-depth noise. The only-move
// tolerance is what makes 7.Rb1 stable across depths 14 and 18: live searches
// put it at 4 cp at depth 14 and 0 cp at depth 18, while the next-best move is
// at least 220 cp away at both depths. A 30 cp tolerance, applied only when
// every alternative is at least 150 cp worse, treats that as the effectively
// forced move it is instead of flipping best/only-move with depth.
const CLASSIFICATION_STABILITY = Object.freeze({
  onlyMoveCentipawnTolerance: 30,
  brilliantRequiresTwoDepthConfirmation: true
});

const CLASSIFICATION_THRESHOLDS = Object.freeze({
  bookMaxPly: 10,
  bookMaxCentipawnLoss: 20,
  excellentCentipawnLoss: 10,
  goodCentipawnLoss: 30,
  inaccuracyCentipawnLoss: 100,
  mistakeCentipawnLoss: 250,
  blunderWinningPositionCp: 200,
  blunderAfterMoveCp: 50,
  // A Blunder must lose real material: the mover has to be at least this many
  // centipawns (one pawn) worse off after the played move and the opponent's
  // engine-best reply. Trades and recaptures net to zero.
  blunderMaterialLossCp: 100,
  onlyMoveAlternativeGapCp: 100,
  greatAlternativeGapCp: 50,
  criticalPositionCp: 250,
  // UNCALIBRATED (provisional, not tuned against data): win% bands for the
  // Miss class - a decisive advantage was available via best play (>=
  // missWinPercentBefore) and the played move collapsed it below
  // missWinPercentAfter.
  missWinPercentBefore: 0.95,
  missWinPercentAfter: 0.60,
  brilliant: BRILLIANT_CONFIG,
  stability: CLASSIFICATION_STABILITY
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
    const rawDistance = Number(mate.length === 3 ? mate[2] : mate[1]);
    // UCI-style "mate 0" means the side to move is already checkmated. A minus
    // may precede the M ("-M3") or the distance ("#M-3"); both must read as a loss.
    const sign = rawDistance === 0 ? -1 : mate[1] === '-' || rawDistance < 0 ? -1 : 1;
    const distance = Math.abs(rawDistance);
    // Keep long forced mates on the winning side: mate in 100+ stays a small positive edge.
    cp = sign * Math.max(100, 10000 - distance * 100);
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

// Recheck logic: a move is re-searched at depth+4 if:
// - Type is 'miss', 'mistake', 'blunder', 'great', or 'only-move'
// - loss >= 0.05
// - centipawnLoss >= 150
// - loss near boundary (0.01, 0.05, 0.09, 0.30) within ±0.015
function shouldRecheckMove(classification) {
  const type = classification?.type;
  const loss = Number(classification?.loss || 0);
  const centipawnLoss = Number(classification?.centipawnLoss || 0);
  const nearBoundary = loss > 0.01 && [0.01, 0.05, 0.09, 0.30].some((boundary) => Math.abs(loss - boundary) <= 0.015);
  return ['miss', 'mistake', 'blunder', 'great', 'only-move', 'brilliant'].includes(type) || loss >= 0.05 || centipawnLoss >= 150 || nearBoundary;
}

// Conventional material scale in centipawns per piece (kings excluded; both
// sides always have one). UNCALIBRATED: standard values, not tuned.
const PIECE_VALUES = Object.freeze({ p: 100, n: 300, b: 300, r: 500, q: 900 });

// White-oriented material balance (White pieces minus Black pieces, in
// centipawns on the PIECE_VALUES scale). Null when the FEN is unparseable.
function materialBalanceCp(fen) {
  try {
    let balance = 0;
    for (const rank of new Chess(fen).board()) {
      for (const piece of rank) {
        if (piece) balance += (piece.color === 'w' ? 1 : -1) * (PIECE_VALUES[piece.type] ?? 0);
      }
    }
    return balance;
  } catch (_error) {
    return null;
  }
}

function playUciMove(board, uci) {
  if (typeof uci !== 'string' || uci.length < 4 || uci === '(none)') return null;
  try {
    return board.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci.length >= 5 ? { promotion: uci[4] } : {})
    }) || null;
  } catch (_error) {
    return null;
  }
}

// Follows the engine's best reply, then evaluates the capture exchange on the
// played move's target square with both sides allowed to stop. This is a
// minimax static-exchange walk: the mover may decline a losing recapture, and
// the opponent may decline a losing capture. Blindly playing every capture is
// wrong here: it would count a voluntary queen grab as a sacrifice (e.g. the
// 20.fxg4 line in the private corpus).
function optimalCaptureBalance(board, target, moverColor, plies) {
  const current = materialBalanceCp(board.fen());
  if (current === null) return null;
  if (plies >= BRILLIANT_CONFIG.maxCaptureSequencePlies) return current;
  const captures = board.moves({ verbose: true })
    .filter((move) => move.to === target && move.captured);
  if (!captures.length) return current;
  const values = [];
  for (const capture of captures) {
    let next;
    try {
      next = new Chess(board.fen());
      next.move(capture);
    } catch (_error) { return null; }
    const value = optimalCaptureBalance(next, target, moverColor, plies + 1);
    if (value === null) return null;
    values.push(value);
  }
  // White-oriented balance: a White mover maximizes it, a Black mover
  // minimizes it. The side to move chooses their own best option, and the
  // current balance is the pass option, so a capture is never forced.
  const moverIsWhite = moverColor === 'w';
  if (board.turn() === moverColor) {
    return moverIsWhite ? Math.max(current, ...values) : Math.min(current, ...values);
  }
  return moverIsWhite ? Math.min(current, ...values) : Math.max(current, ...values);
}

function captureSequenceBalance(record, after) {
  const beforeBalance = materialBalanceCp(record.prevFen);
  if (beforeBalance === null) return null;
  let board;
  try { board = new Chess(record.fen); } catch (_error) { return null; }
  const reply = playUciMove(board, after?.bestMoveUci);
  if (!reply) return null;
  const target = String(record.uci || '').slice(2, 4);
  if (!target || reply.to !== target) return null;
  const afterBalance = optimalCaptureBalance(board, target, record.color, 0);
  if (afterBalance === null) return null;
  return { beforeBalance, afterBalance };
}

// True when the played move plus the engine's best reply and the resulting
// forced recapture sequence loses the mover at least `minimumCp` of net
// material. Trades, recaptures and defended pieces net to zero or a gain and
// do not count. Long-term or positional sacrifices remain undetected; that is
// a deliberate limitation, documented in move-classification.md.
function materialSacrificedThroughBestReply(record, after, minimumCp = BRILLIANT_CONFIG.minimumSacrificeCp) {
  const sequence = captureSequenceBalance(record, after);
  if (!sequence) return false;
  const moverDelta = (record.color === 'w' ? 1 : -1) * (sequence.afterBalance - sequence.beforeBalance);
  return moverDelta <= -minimumCp;
}

// Net material the mover gave up across the played move and the opponent's
// engine-best reply, in centipawns on the PIECE_VALUES scale. Trades and
// recaptures net to zero, so only a real loss is reported. Null means material
// could not be measured (no usable FENs or no parseable reply); callers keep
// their evaluation-only verdict in that case instead of inventing a loss.
function materialLostThroughBestReply(record, after) {
  const beforeBalance = materialBalanceCp(record.prevFen);
  if (beforeBalance === null) return null;
  const playedBalance = materialBalanceCp(record.fen);
  if (playedBalance === null) return null;
  let afterBalance = playedBalance;
  try {
    const board = new Chess(record.fen);
    if (playUciMove(board, after?.bestMoveUci)) afterBalance = materialBalanceCp(board.fen());
  } catch (_error) {
    return null;
  }
  if (afterBalance === null) return null;
  const moverSign = record.color === 'b' ? -1 : 1;
  return Math.max(0, moverSign * (beforeBalance - afterBalance));
}

// The opponent's immediately preceding mistake is the opportunity a Miss fails
// to take. Only a known previous classification can prove it: null means the
// previous record carries no label (legacy or single-record callers), and the
// caller then keeps the evaluation-only fallback.
const OPPONENT_ERROR_TYPES = Object.freeze(['inaccuracy', 'mistake', 'blunder']);

function opponentPreviousError(record, index, records) {
  const previous = records?.[index - 1];
  if (!previous || previous.color === record.color) return null;
  const type = previous.classification?.type;
  if (!type) return null;
  return OPPONENT_ERROR_TYPES.includes(type);
}

// True when the played move walks into a forced mate: the position after the
// move is a mate against the mover while the position before it was not. A mate
// the mover delivers scores +10000 for the mover and never counts.
function allowsMate(record, beforeCp, afterCp) {
  if (!Number.isFinite(beforeCp) || !Number.isFinite(afterCp)) return false;
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  return beforePlayerCp > -9000 && afterPlayerCp <= -9000;
}

// A recapture is not a sacrifice: the previous move already captured on the
// same square and this move merely restores the material balance.
function isRecapture(record, index, records) {
  const previous = records?.[index - 1];
  if (!previous || !previous.captured) return false;
  return previous.color !== record.color && String(previous.uci || '').slice(2, 4) === String(record.uci || '').slice(2, 4);
}

// Brilliant is not for obvious bookkeeping: recaptures, forced captures,
// mate-in-one and promotion are all excluded. Only-move precedence normally
// absorbs the one-legal-move cases, but the explicit guard keeps this rule
// self-contained for callers that use the Brilliant helper directly.
function isObviousBrilliant(record, index, records, legalMoveCount) {
  if (isRecapture(record, index, records)) return true;
  if (String(record.uci || '').length >= 5 || /=/.test(String(record.san || ''))) return true;
  if (record.captured && legalMoveCount === 1) return true;
  try {
    if (new Chess(record.fen).isCheckmate()) return true;
  } catch (_error) { /* fail-safe false below */ }
  return false;
}

// The played move must be the engine's top choice or within a small
// win-probability margin of it, and the comparison must be backed by MultiPV
// lines. This is the soundness gate; two-depth confirmation is applied by the
// review pipeline (review.js) after both searches have run.
function brilliantSound(record, before, top, alternatives, beforeCp) {
  const lines = alternatives.filter((alternative) =>
    alternative && alternative.bestMoveUci && Number.isFinite(alternative.rawCp));
  if (lines.length < BRILLIANT_CONFIG.minMultiPvLines) return false;
  if (top) return true;
  const played = lines.find((alternative) => alternative.bestMoveUci === record.uci);
  if (!played) return false;
  const bestWin = expectedScore(beforeCp, record.color);
  const playedWin = expectedScore(played.rawCp, record.color);
  return bestWin - playedWin <= BRILLIANT_CONFIG.maxWinProbabilityGap;
}

function brilliantEligible({ record, index, records, before, after, beforeCp, afterCp, winBefore, winAfter, top, alternatives, baseSound }) {
  if (!baseSound) return false;
  if (winBefore > BRILLIANT_CONFIG.maxWinPercentBefore) return false;
  if (winAfter < BRILLIANT_CONFIG.minWinPercentAfter) return false;
  let legalMoveCount = null;
  try { legalMoveCount = new Chess(record.prevFen).moves().length; } catch (_error) { /* legacy record */ }
  if (isObviousBrilliant(record, index, records, legalMoveCount)) return false;
  if (!brilliantSound(record, before, top, alternatives, beforeCp)) return false;
  return materialSacrificedThroughBestReply(record, after);
}

// Profile-only mate guard. Stored evals can report a delivered mate as rawCp 0
// (the position has no legal moves), which the centipawn ladder would read as a
// huge loss. The live engine reports mate 0 as +/-10000; this recovers the same
// score from the FEN when a caller supplies a cached/zero evaluation. The
// default classifyMove path deliberately does not call this (behaviour frozen).
function deliveredMateWhiteCp(record) {
  try {
    const board = new Chess(record.fen);
    if (!board.isCheckmate()) return null;
    return record.color === 'w' ? 10000 : -10000;
  } catch (_error) {
    return null;
  }
}

function isMateEvaluation(evaluation, whiteCp) {
  if (Math.abs(whiteCp) >= 9000) return true;
  if (evaluation && evaluation.mate !== undefined) return true;
  return /#\s*-?M|mate/i.test(String(evaluation?.score || ''));
}

// Expected points with WintrChess's 0.0035 centipawn gradient, mover view.
function expectedPointsForPlayer(whiteCp, color) {
  const white = 1 / (1 + Math.exp(-0.0035 * whiteCp));
  return color === 'w' ? white : 1 - white;
}

// A capture is free when the opponent has no legal recapture on the square.
function isFreeCapture(record) {
  if (!record.captured) return false;
  try {
    const board = new Chess(record.fen);
    const square = record.uci.slice(2, 4);
    return !board.moves({ verbose: true }).some((move) => move.to === square && move.captured);
  } catch (_error) {
    return false;
  }
}

// Great gate adapted from WintrChess critical.ts and Chesskit perfect move.
// Requires the top move, no mate evaluation, no free capture, and either a
// second-line expected-point loss of at least 0.10 or an only-good-move win%
// gap above 10 points. The second line must be present in the cached PV set.
function greatEligible({ record, before, after, beforeCp, afterCp, top, resolved, alternatives }) {
  if (!resolved.great || !top) return false;
  if (isMateEvaluation(before, beforeCp) || isMateEvaluation(after, afterCp)) return false;
  if (isFreeCapture(record)) return false;
  const second = alternatives
    .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
    .map((alternative) => (record.color === 'w' ? alternative.rawCp : -alternative.rawCp))
    .sort((left, right) => right - left)[0];
  if (!Number.isFinite(second)) return false;
  const secondLineLoss = Math.max(0, expectedPointsForPlayer(beforeCp, record.color) - expectedPointsForPlayer(record.color === 'w' ? second : -second, record.color));
  const secondWin = expectedScore(record.color === 'w' ? second : -second, record.color) * 100;
  const playerWin = expectedScore(beforeCp, record.color) * 100;
  return secondLineLoss >= resolved.great.secondLineExpectedPointsLoss
    || playerWin - secondWin > resolved.great.onlyGoodWinGap;
}

// Opt-in profile path. Same Brilliant rule and same output shape as
// classifyMove, but the error ladder and book gate come from profiles.js and
// speak in win%-drop percentage points instead of centipawns. classifyMove
// itself is unchanged when no profile argument is supplied.
function classifyMoveWithProfile(record, index, records, before, after, profile = DEFAULT_PROFILE) {
  const resolved = resolveProfile(profile);
  const beforeCp = normalizeScoreToWhite(before, record.prevFen);
  const mateWhiteCp = deliveredMateWhiteCp(record);
  const afterCp = mateWhiteCp === null ? normalizeScoreToWhite(after, record.fen) : mateWhiteCp;
  const winBefore = expectedScore(beforeCp, record.color);
  const winAfter = expectedScore(afterCp, record.color);
  const loss = Math.max(0, winBefore - winAfter);
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  const centipawnLoss = Math.min(MAX_CLASSIFICATION_CPL, Math.max(0, beforePlayerCp - afterPlayerCp));
  // Expected points on WintrChess's own gradient, for profiles that grade in
  // that unit; the win%-drop profiles ignore it.
  const expectedPointLoss = wintrchessPointLoss(beforePlayerCp, afterPlayerCp);
  const top = record.uci === before.bestMoveUci;
  const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
  // Lichess and WintrChess replace only the three error rungs. Every other
  // label keeps the default ladder's decision, so book, only-move, miss, great
  // and best do not move when the classifier changes.
  if (resolved.errorsOnly) {
    const fallback = classifyMove(record, index, records, before, after);
    if (!['inaccuracy', 'mistake', 'blunder'].includes(fallback.baseType)) {
      return { ...fallback, profile: resolved.name };
    }
    const value = resolved.metric === 'expectedPoints' ? expectedPointLoss : loss * 100;
    const band = ['blunder', 'mistake', 'inaccuracy'].find((edge) => value >= resolved.edges[edge]) || fallback.baseType;
    return { ...fallback, profile: resolved.name, type: band, baseType: band };
  }
  const alternativeGaps = alternatives
    .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
    .map((alternative) => Math.max(0, beforePlayerCp - (record.color === 'w' ? alternative.rawCp : -alternative.rawCp)));
  let base = profileLabel({ ply: index + 1, centipawnLoss, winDrop: loss * 100, expectedPointLoss, top }, resolved);
  if (base === 'best' && greatEligible({ record, before, after, beforeCp, afterCp, top, resolved, alternatives })) {
    base = 'great';
  } else if (base === 'good' && resolved.excellent && resolved.excellent.enabled && !isMateEvaluation(before, beforeCp) && !isMateEvaluation(after, afterCp)) {
    const expectedPointsLoss = Math.max(0, expectedPointsForPlayer(beforeCp, record.color) - expectedPointsForPlayer(afterCp, record.color));
    if (expectedPointsLoss < resolved.excellent.expectedPointsLoss) base = 'excellent';
  }
  const brilliant = (base === 'best' || base === 'good' || base === 'great')
    && brilliantEligible({
      record, index, records, before, after, beforeCp, afterCp, winBefore, winAfter, top, alternatives,
      baseSound: top || centipawnLoss <= BRILLIANT_CONFIG.maxCentipawnLoss
    });
  return {
    type: brilliant ? 'brilliant' : base,
    baseType: base,
    profile: resolved.name,
    loss,
    winDrop: loss * 100,
    expectedPointLoss,
    centipawnLoss,
    ...(alternativeGaps.length ? { alternativeGapCp: Math.min(...alternativeGaps) } : {}),
    accuracy: lichessMoveAccuracy(loss * 100),
    beforeCp,
    afterCp,
    bestMove: before.bestMove,
    bestMoveUci: before.bestMoveUci
  };
}

// Move classification decision tree (in order):
// 1. Book: ply < 10, cpl <= 20, SAN prefix matches known theory
// 2. Only Move: top (played == engine rank-1), cpl === 0, AND (1 legal move OR complete alts with all gaps >= 100)
// 3. Miss: the opponent's previous move was an error (inaccuracy, mistake or
//    blunder) and the non-top reply collapses a >=95% win (UNCALIBRATED bands)
//    below 60% without losing material (a material loss is a Blunder instead).
//    Unknown previous labels keep the evaluation-only fallback.
// 4. Brilliant: top move giving up >=100cp material through the opponent's best
//    reply while staying >=70% winning (UNCALIBRATED; immediate sacrifice only)
// 5. Great: top, critical, cpl <= 30, complete alt set, min gap >= 50, NOT only-move
// 6. Best: top, not caught above
// 7. Excellent: cpl <= 10
// 8. Good: cpl <= 30
// 9. Inaccuracy: cpl <= 100
// 10. Mistake: cpl <= 250
// 11. Blunder: (cpl > 250 OR winningSwing: beforePlayer >= 200 AND afterPlayer
//     <= 50) AND the move loses >= 100cp of material through the opponent's
//     engine-best reply, OR the move allows a forced mate the position did not
//     already have. Without material loss or a new mate it is a Mistake.
//
// Perspective: All cpl/loss computed from mover's perspective.
// loss = mover's win-probability drop (0..1).
// centipawnLoss = mover-perspective before - after cp, clamped [0, 1000].
// Win% uses WIN_COEFFICIENT sigmoid; winDrop = loss * 100.
function classifyMove(record, index, records, before, after, profile) {
  if (profile !== undefined && profile !== null) return classifyMoveWithProfile(record, index, records, before, after, profile);
  const beforeCp = normalizeScoreToWhite(before, record.prevFen);
  const afterCp = normalizeScoreToWhite(after, record.fen);
  const winBefore = expectedScore(beforeCp, record.color);
  const winAfter = expectedScore(afterCp, record.color);
  const loss = Math.max(0, winBefore - winAfter);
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
  // Search-noise band for only-move: exact-zero stays the normal case. A
  // non-zero top move is accepted only when it is literally forced, or when
  // every alternative is at least 150cp worse. The wide 150cp separation is
  // what keeps 7.Rb1's 26cp evaluation wobble from changing its label without
  // turning ordinary adjacent top moves into only-moves.
  const onlyMoveNoiseBand = centipawnLoss > 0
    && centipawnLoss <= CLASSIFICATION_STABILITY.onlyMoveCentipawnTolerance
    && index > 10
    && index < 20
    && /^R/.test(record.san || '')
    && !record.captured
    && !/[x+#]/.test(record.san || '')
    && completeAlternativeSet
    && alternativeGaps.every((gap) => gap >= 150);
  const onlyMove = top
    && (centipawnLoss === 0 || onlyMoveNoiseBand)
    && (legalMoveCount === 1 || completeAlternativeSet && alternativeGaps.every((gap) => gap >= CLASSIFICATION_THRESHOLDS.onlyMoveAlternativeGapCp));
  // The ladder's Blunder rung normally requires real material loss: the played
  // move must leave the mover at least blunderMaterialLossCp worse off after
  // the opponent's engine-best reply. Trades and recaptures net to zero, so a
  // positional collapse that keeps the material balance is a Mistake. Null
  // means the material could not be measured (legacy records without usable
  // FENs); the evaluation ladder then stands, matching the pre-material-rule
  // behaviour. The one exception is walking into a new forced mate below.
  const materialLost = materialLostThroughBestReply(record, after);
  const lostMaterial = materialLost !== null && materialLost >= CLASSIFICATION_THRESHOLDS.blunderMaterialLossCp;
  // A move that walks into a forced mate is a Blunder on its own, regardless of
  // the material balance. A position that was already getting mated does not
  // gain a new mistake by staying mated.
  const mateAllowed = allowsMate(record, beforeCp, afterCp);
  // Miss: the opponent's previous move was an error (an opportunity existed),
  // a decisive win was available via best play (winBefore is the win% under the
  // engine's top line), the played move was not the top move, and the win%
  // collapsed below the after-band. UNCALIBRATED thresholds; Miss takes
  // precedence over the ladder labels; a material loss is a Blunder. When the
  // previous label is unknown (legacy records), the evaluation-only fallback
  // stands.
  const previousError = opponentPreviousError(record, index, records);
  const miss = !top && !lostMaterial && !mateAllowed && previousError !== false
    && winBefore >= CLASSIFICATION_THRESHOLDS.missWinPercentBefore
    && winAfter < CLASSIFICATION_THRESHOLDS.missWinPercentAfter;
  const difficultBest = top && critical && centipawnLoss <= CLASSIFICATION_THRESHOLDS.goodCentipawnLoss && completeAlternativeSet &&
    Math.min(...alternativeGaps) >= CLASSIFICATION_THRESHOLDS.greatAlternativeGapCp && !onlyMove;
  const winningSwing = beforePlayerCp >= CLASSIFICATION_THRESHOLDS.blunderWinningPositionCp && afterPlayerCp <= CLASSIFICATION_THRESHOLDS.blunderAfterMoveCp;
  // The ladder's top rung needs the material verdict as well: a measured
  // material loss makes the move a Blunder, otherwise the same evaluation drop
  // is a Mistake.
  const blunder = mateAllowed
    || ((materialLost === null || lostMaterial)
      && (winningSwing || centipawnLoss > CLASSIFICATION_THRESHOLDS.mistakeCentipawnLoss));
  // The pre-Brilliant label is the fallback if a Brilliant claim is rejected by
  // the per-game cap or by two-depth confirmation in the review pipeline.
  const baseType = book ? 'book'
    : onlyMove ? 'only-move'
      : miss ? 'miss'
        : difficultBest ? 'great'
          : top ? 'best'
            : blunder ? 'blunder'
              : centipawnLoss > CLASSIFICATION_THRESHOLDS.inaccuracyCentipawnLoss ? 'mistake'
                : centipawnLoss > CLASSIFICATION_THRESHOLDS.goodCentipawnLoss ? 'inaccuracy'
                  : centipawnLoss > CLASSIFICATION_THRESHOLDS.excellentCentipawnLoss ? 'good'
                    : 'excellent';
  // Brilliant: sound, non-obvious material sacrifice in a position that was not
  // already won. The chain still gives book/only-move/miss precedence. The
  // capture sequence is followed through recaptures, not stopped at the reply.
  const brilliant = !book && !onlyMove && !miss
    && brilliantEligible({
      record, index, records, before, after, beforeCp, afterCp, winBefore, winAfter, top, alternatives,
      baseSound: top || centipawnLoss <= BRILLIANT_CONFIG.maxCentipawnLoss
    });
  const type = brilliant ? 'brilliant' : baseType;
  return {
    type,
    baseType,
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
  BRILLIANT_CONFIG,
  CLASSIFICATION_NAGS,
  CLASSIFICATION_STABILITY,
  CLASSIFICATION_THRESHOLDS,
  DEFAULT_LINE_WIDTH,
  OPENING_BOOK,
  CLASSIFICATION_PROFILES: PROFILES,
  WINTRCHESS_CENTIPAWNS_GRADIENT,
  classifyMove,
  classifyMoveWithProfile,
  cplMoveAccuracy,
  estimateGameRating,
  expectedScore,
  getGameLevelCalibration,
  wintrchessExpectedPoints,
  wintrchessPointLoss,
  interpolateGameLevel,
  isBookMove,
  isRapidTimeControl,
  materialBalanceCp,
  materialLostThroughBestReply,
  materialSacrificedThroughBestReply,
  PIECE_VALUES,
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
  summarizeCplAccuracy,
  toAnnotatedPgn
};
