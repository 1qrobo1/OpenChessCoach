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
const { extractMultiPvMetrics, assessPositionSharpness } = require('./sharpness');
const { MAIA_ELO_BANDS, clampElo, estimateMaiaMoves, selectMaiaBotMove } = require('./maia');
const {
  DEFAULT_SAFE_ALT,
  parsePlayerElo,
  ratingTierForElo,
  resolveRatingAdjustedPolicy
} = require('./rating-policy');
const {
  DEFAULT_SYZYGY_ENDPOINT,
  MAX_SYZYGY_PIECES,
  countPiecesFromFen,
  strictWdlTier,
  evaluateSyzygyOverride,
  createSyzygyFenCache,
  defaultSyzygyCache,
  probeSyzygyPosition,
  applySyzygyOverridesToRecords
} = require('./syzygy-probe');
const {
  ML_WEIGHTS_META,
  extractPieceGraphFeatures,
  parsePgnMainlineClocks,
  classifyGameHybrid: classifyGameHybridRaw
} = require('./ml-classifier');
const {
  RATING_PARAMS,
  eloExpectedPoints,
  baselineAccuracy,
  computeGameAccuracy,
  computeGameRating
} = require('./rating');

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

// Extended ECO opening theory used by profile-based theory-aware Book detection
// (kept separate from BOOK_LINES/OPENING_BOOK so default classifyMove remains frozen).
const EXTENDED_BOOK_LINES = [
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'd6', 'c3', 'O-O'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'c3', 'd6', 'O-O', 'O-O'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Na5', 'Bb5', 'c6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nxe4', 'd4', 'Nd6', 'Bxc6', 'dxc6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nc3', 'Bb4', 'Nxc6', 'bxc6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Bc5', 'Be3', 'Qf6', 'c3', 'Nge7'],
  ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4', 'd4', 'd5', 'Bd3', 'Nc6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bb5', 'Bb4', 'O-O', 'O-O', 'd3', 'd6'],
  ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4', 'Nf3', 'Bc5', 'd4', 'Bb4'],
  ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4', 'Nxe4', 'Qh5', 'Nd6', 'Bb3', 'Nc6'],
  ['e4', 'e5', 'f4', 'exf4', 'Nf3', 'g5', 'h4', 'g4', 'Ne5', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nc3', 'Be7'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e5'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'g6', 'Be3', 'Bg7'],
  ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'e5', 'Ndb5', 'd6'],
  ['e4', 'c5', 'Nf3', 'Nc6', 'Bb5', 'g6', 'O-O', 'Bg7', 'Re1', 'Nf6', 'c3', 'O-O'],
  ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'a6', 'Nc3', 'Qc7', 'Bd3', 'Nf6'],
  ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5', 'd4', 'cxd4', 'Nf3', 'Nc6', 'cxd4', 'd6'],
  ['e4', 'c5', 'Nc3', 'Nc6', 'g3', 'g6', 'Bg2', 'Bg7', 'd3', 'd6', 'Be3', 'e5'],
  ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Bb4', 'e5', 'c5', 'a3', 'Bxc3', 'bxc3', 'Ne7'],
  ['e4', 'e6', 'd4', 'd5', 'Nd2', 'Nf6', 'e5', 'Nfd7', 'Bd3', 'c5', 'c3', 'Nc6'],
  ['e4', 'e6', 'd4', 'd5', 'e5', 'c5', 'c3', 'Nc6', 'Nf3', 'Qb6', 'a3', 'c4'],
  ['e4', 'e6', 'd4', 'd5', 'exd5', 'exd5', 'Nf3', 'Nf6', 'Bd3', 'Bd6', 'O-O', 'O-O'],
  ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6'],
  ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'Be3', 'Qb6'],
  ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Bd3', 'Nc6', 'c3', 'Nf6', 'Bf4', 'Bg4'],
  ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Bd3', 'Nc6', 'c3', 'Nf6', 'h3', 'g6', 'Nf3', 'Bg7', 'O-O', 'O-O'],
  ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'c4', 'Nf6', 'cxd5', 'Nxd5'],
  ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'c4', 'Nf6', 'Nc3', 'e6', 'Nf3', 'Be7'],
  ['e4', 'c6', 'Nf3', 'd5', 'exd5', 'cxd5', 'd4', 'Nc6'],
  ['e4', 'c6', 'Nf3', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5'],
  ['e4', 'c6', 'Nc3', 'd5', 'Nf3', 'Bg4', 'h3', 'Bxf3', 'Qxf3', 'e6'],
  ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'Nf6', 'Nf3', 'Bf5', 'Bc4', 'e6'],
  ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6', 'Nf3', 'Bg4', 'Be2', 'e6', 'O-O', 'Be7'],
  ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Nf3', 'Bg7', 'Be2', 'O-O', 'O-O', 'c6'],
  ['e4', 'g6', 'd4', 'Bg7', 'Nc3', 'd6', 'Nf3', 'a6', 'Be2', 'b5', 'O-O', 'Bb7'],
  ['d4', 'e5', 'dxe5', 'Nc6', 'Nf3', 'Qe7', 'Bf4', 'Qb4'],
  ['d4', 'g6', 'c4', 'Bg7', 'Nc3', 'd6', 'e4', 'Nf6'],
  ['d4', 'd5', 'e3', 'Nf6', 'Bd3', 'e6', 'Nd2', 'c5', 'c3', 'Nc6'],
  ['d4', 'd5', 'Nf3', 'Nf6', 'e3', 'e6', 'Bd3', 'c5', 'c3', 'Nc6'],
  ['d4', 'Nf6', 'e3', 'd5', 'Bd3', 'e6', 'Nd2', 'c5', 'c3', 'Nc6'],
  ['d4', 'Nf6', 'Nf3', 'c5', 'c3', 'cxd4', 'cxd4', 'd5'],
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'h6'],
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'cxd5', 'exd5', 'Bg5', 'Be7', 'e3', 'c6'],
  ['d4', 'd5', 'c4', 'dxc4', 'Nf3', 'Nf6', 'e3', 'e6', 'Bxc4', 'c5', 'O-O', 'a6'],
  ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4', 'a4', 'Bf5', 'e3', 'e6'],
  ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'e6', 'e3', 'Nbd7', 'Bd3', 'dxc4'],
  ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5'],
  ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5', 'cxd5', 'Nxd5', 'e4', 'Nxc3', 'bxc3', 'Bg7'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'O-O', 'Bd3', 'd5', 'Nf3', 'c5'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'Qc2', 'O-O', 'a3', 'Bxc3', 'Qxc3', 'b6'],
  ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2', 'Be7', 'Nf3', 'O-O', 'O-O', 'dxc4'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6', 'g3', 'Ba6', 'b3', 'Bb4', 'Bd2', 'Be7'],
  ['d4', 'Nf6', 'c4', 'c5', 'd5', 'e6', 'Nc3', 'exd5', 'cxd5', 'd6', 'e4', 'g6'],
  ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4', 'c5', 'e3', 'Nc6', 'c3', 'Qb6', 'Qb3', 'c4'],
  ['d4', 'Nf6', 'Bg5', 'Ne4', 'Bf4', 'd5', 'e3', 'c5', 'Bd3', 'Nf6', 'c3', 'Nc6'],
  ['d4', 'f5', 'g3', 'Nf6', 'Bg2', 'e6', 'Nf3', 'Be7', 'O-O', 'O-O', 'c4', 'd6'],
  ['c4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6', 'g3', 'Bb4', 'Bg2', 'O-O', 'O-O', 'e4'],
  ['c4', 'c5', 'Nc3', 'Nc6', 'g3', 'g6', 'Bg2', 'Bg7', 'Nf3', 'Nf6', 'O-O', 'O-O'],
  ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2', 'c6', 'O-O', 'Bf5', 'd3', 'e6', 'Nbd2', 'h6'],
  ['Nf3', 'c6', 'g3', 'd5', 'Bg2', 'Bf5', 'O-O', 'e6', 'd3', 'Nf6'],
  ['b3', 'e5', 'Bb2', 'Nc6', 'e3', 'Nf6', 'Bb5', 'Bd6', 'Na3', 'a6'],
  ['e4', 'e5', 'Bc4', 'Nf6', 'd3', 'Nc6', 'Nf3', 'Bc5', 'O-O', 'd6'],
  ['e4', 'e5', 'Bc4', 'Bc5', 'Nf3', 'Nc6', 'c3', 'Nf6', 'd3', 'd6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4', 'c3', 'Ba5', 'd4', 'exd4'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Be7', 'd4', 'd6', 'O-O', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd4', 'exd4', 'O-O', 'Nxe4'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4', 'Bc5', 'Nxc6', 'Qf6', 'Qd2', 'dxc6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'd4', 'exd4', 'Nxd4', 'Bb4', 'Nxc6', 'bxc6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'Nf6', 'd4', 'Nxe4', 'd5', 'Ne7'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'd5', 'Qa4', 'Nf6', 'Nxe5', 'Bd6'],
  ['e4', 'e5', 'd4', 'exd4', 'Qxd4', 'Nc6', 'Qe3', 'Nf6', 'Nc3', 'Bb4'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O', 'f6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Bc5', 'c3', 'Nf6', 'O-O', 'O-O'],
  ['e4', 'e5', 'Nf3', 'd6', 'd4', 'Nd7', 'Bc4', 'c6', 'O-O', 'Be7'],
  ['e4', 'c5', 'Bc4', 'e6', 'Nc3', 'Nc6', 'Nf3', 'Nf6', 'O-O', 'd5'],
  ['e4', 'c5', 'd4', 'cxd4', 'c3', 'dxc3', 'Nxc3', 'Nc6', 'Nf3', 'd6', 'Bc4', 'e6'],
  ['e4', 'c5', 'Nf3', 'd6', 'Bb5', 'Bd7', 'Bxd7', 'Qxd7', 'O-O', 'Nc6'],
  ['e4', 'c5', 'c3', 'd5', 'exd5', 'Qxd5', 'd4', 'Nf6', 'Nf3', 'e6'],
  ['e4', 'c5', 'Nf3', 'e6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'Nc6'],
  ['e4', 'c6', 'd4', 'd5', 'e5', 'c5', 'dxc5', 'Nc6', 'Nf3', 'Bg4'],
  ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7', 'Nf3', 'Ngf6'],
  ['e4', 'c6', 'd4', 'd5', 'f3', 'dxe4', 'fxe4', 'e5', 'Nf3', 'exd4'],
  ['e4', 'd5', 'exd5', 'Nf6', 'd4', 'Nxd5', 'Nf3', 'Bg4', 'Be2', 'e6'],
  ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qd6', 'd4', 'Nf6', 'Nf3', 'c6'],
  ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qd8', 'd4', 'Nf6', 'Nf3', 'Bg4'],
  ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'e6', 'Nf3', 'c5', 'c3', 'Nc6', 'Nbd2', 'Bd6'],
  ['d4', 'd5', 'Bf4', 'Bf5', 'e3', 'e6', 'Nf3', 'Nf6', 'c4', 'c6'],
  ['d4', 'd5', 'Nc3', 'Nf6', 'Bf4', 'e6', 'e3', 'c5', 'Nb5', 'Na6'],
  ['d4', 'Nf6', 'Bf4', 'd5', 'e3', 'c5', 'c3', 'Nc6', 'Nd2', 'e6', 'Ngf3', 'Bd6'],
  ['d4', 'd5', 'c4', 'c6', 'Nc3', 'Nf6', 'Nf3', 'dxc4', 'a4', 'Bf5'],
  ['d4', 'd5', 'c4', 'e6', 'Nf3', 'Nf6', 'Nc3', 'Be7', 'Bf4', 'O-O'],
  // Additional ECO mainlines & common move-order transpositions
  ['d4', 'c6', 'c4', 'd5', 'Nf3', 'Nf6', 'Nc3', 'dxc4'],
  ['d4', 'c6', 'Nf3', 'd5', 'Bf4', 'Nf6', 'e3', 'Bf5'],
  ['d4', 'c5', 'd5', 'e5', 'e4', 'd6', 'Nc3', 'Be7'],
  ['d4', 'c5', 'dxc5', 'e6', 'Nc3', 'Bxc5', 'Nf3', 'Nf6'],
  ['d4', 'c5', 'c3', 'cxd4', 'cxd4', 'd5', 'Nc3', 'Nf6'],
  ['d4', 'c5', 'e3', 'cxd4', 'exd4', 'd5', 'Nf3', 'Nc6'],
  ['d4', 'e6', 'c4', 'd5', 'Nc3', 'Nf6', 'Nf3', 'Be7'],
  ['d4', 'e6', 'e4', 'd5', 'Nc3', 'Nf6', 'e5', 'Nfd7'],
  ['d4', 'e6', 'Nf3', 'd5', 'Bf4', 'Nf6', 'e3', 'c5'],
  ['d4', 'e6', 'c4', 'Bb4', 'Bd2', 'Bxd2', 'Qxd2', 'Nf6'],
  ['e3', 'e5', 'd4', 'exd4', 'exd4', 'd5', 'Nf3', 'Nf6'],
  ['e3', 'd5', 'd4', 'Nf6', 'Nf3', 'e6', 'Bd3', 'c5'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6', 'Bc4', 'Bc5', 'O-O', 'd6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Bc5', 'Nxe5', 'Nxe5', 'd4', 'Bd6'],
  ['e4', 'e5', 'Nf3', 'Nf6', 'Nc3', 'Nc6', 'Bb5', 'Bb4', 'O-O', 'O-O'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'd6', 'd4', 'Bd7', 'Nc3', 'Nf6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'f5', 'Nc3', 'fxe4', 'Nxe4', 'd5'],
  ['e4', 'e5', 'd3', 'Nf6', 'Nf3', 'Nc6', 'Be2', 'd5', 'Nbd2', 'Bc5'],
  ['e4', 'd5', 'e5', 'c5', 'Nf3', 'Nc6', 'c3', 'Bg4'],
  ['e4', 'c6', 'd3', 'd5', 'Nd2', 'e5', 'Ngf3', 'Bd6'],
  ['e4', 'b6', 'd4', 'Bb7', 'Nc3', 'e6', 'Nf3', 'Bb4'],
  ['f4', 'd5', 'Nf3', 'Nf6', 'e3', 'g6', 'Be2', 'Bg7'],
  ['g3', 'd5', 'Bg2', 'Nf6', 'Nf3', 'c6', 'O-O', 'Bf5'],
  ['c4', 'Nf6', 'Nc3', 'e6', 'e4', 'd5', 'e5', 'd4'],
  ['c4', 'e6', 'Nc3', 'd5', 'd4', 'Nf6', 'Nf3', 'Be7']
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

function expectedScore(whiteCp, color, slopeMultiplier = 1) {
  const slope = Number.isFinite(slopeMultiplier) && slopeMultiplier > 0 ? slopeMultiplier : 1;
  const white = 1 / (1 + Math.exp(-WIN_COEFFICIENT * slope * whiteCp));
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

const CHESSCOM_WIN_COEFFICIENT = 0.004;

function chesscomWinPercent(centipawns) {
  return 100 / (1 + Math.exp(-CHESSCOM_WIN_COEFFICIENT * centipawns));
}

// PubAPI-calibrated Elo-scaled CAPS2-GeoVol accuracy for Chess.com-style review.
// Fitted strictly on >=2023 Chess.com PubAPI games across all 6 Elo brackets (400..2800).
function chesscomGameAccuracy(records, color, options = {}) {
  return computeGameAccuracy(records, color, options);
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

// PubAPI-anchored sigmoidal single-game Performance Rating (rounded to multiples of 50)
// anchored to empirical baseline mu_acc(playerRating, timeClass), opponent rating, and outcome.
function chesscomEstimateGameRating(accuracy, _opponentAccuracy, playerRating, opponentRating, result, color, options = {}) {
  return computeGameRating({
    accuracy,
    playerElo: playerRating,
    opponentElo: opponentRating,
    result,
    color,
    timeClass: options?.timeClass || 'rapid'
  }, options);
}

let extendedBookPositionKeysCache = null;

function positionBookKey(plyIndex, fen) {
  if (typeof fen !== 'string' || !fen) return '';
  const parts = fen.split(' ');
  if (parts.length < 3) return '';
  return `${plyIndex}:${parts[0]} ${parts[1]} ${parts[2]}`;
}

function getExtendedBookPositionKeys() {
  if (extendedBookPositionKeysCache) return extendedBookPositionKeysCache;
  const keys = new Set();
  const lines = [
    ...BOOK_LINES,
    ...OPENING_BOOK.map(([, moves]) => moves.split(/\s+/)),
    ...EXTENDED_BOOK_LINES
  ];
  for (const line of lines) {
    const board = new Chess();
    for (let ply = 0; ply < line.length; ply += 1) {
      let played = null;
      try {
        played = board.move(line[ply]);
      } catch (_error) {
        played = null;
      }
      if (!played) break;
      const key = positionBookKey(ply, board.fen());
      if (key) keys.add(key);
    }
  }
  extendedBookPositionKeysCache = keys;
  return keys;
}

function isBookMove(records, index, centipawnLoss, bookConfig = null) {
  const san = records[index]?.san || '';
  const normalized = normalizeSan(san);
  const maxPly = bookConfig ? (bookConfig.theoryMaxPly ?? bookConfig.maxPly) : CLASSIFICATION_THRESHOLDS.bookMaxPly;
  const maxCpl = bookConfig ? (bookConfig.theoryMaxCentipawnLoss ?? bookConfig.maxCentipawnLoss) : CLASSIFICATION_THRESHOLDS.bookMaxCentipawnLoss;
  if (!normalized || index >= maxPly || centipawnLoss > maxCpl) return false;

  const played = records.slice(0, index + 1).map((record) => normalizeSan(record.san));
  const knownTheory = [
    ...BOOK_LINES,
    ...OPENING_BOOK.map(([, moves]) => moves.split(/\s+/)),
    ...(bookConfig?.useExtendedBook ? EXTENDED_BOOK_LINES : [])
  ];
  if (knownTheory.some((line) => line.length >= played.length &&
    line.slice(0, played.length).every((move, moveIndex) => move === played[moveIndex]))) {
    return true;
  }
  if (bookConfig?.useExtendedBook && records[index]?.fen) {
    const key = positionBookKey(index, records[index].fen);
    if (key && getExtendedBookPositionKeys().has(key)) return true;
  }
  return false;
}

// Recheck logic: a move is re-searched at depth+4 if:
// - Type is 'miss', 'mistake', 'blunder', 'great', 'only-move', or 'brilliant'
// - loss >= 0.05
// - centipawnLoss >= 150
// - loss near calibrated chesscom classification boundaries (0.028, 0.059, 0.12, 0.25) within ±0.015
function shouldRecheckMove(classification) {
  const type = classification?.type;
  const loss = Number(classification?.loss || 0);
  const centipawnLoss = Number(classification?.centipawnLoss || 0);
  const nearBoundary = loss > 0.01 && [0.028, 0.059, 0.12, 0.25].some((boundary) => Math.abs(loss - boundary) <= 0.015);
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

function captureSequenceBalance(record, after, { allowEnPrise = false } = {}) {
  const beforeBalance = materialBalanceCp(record.prevFen);
  if (beforeBalance === null) return null;
  let board;
  try { board = new Chess(record.fen); } catch (_error) { return null; }
  const reply = playUciMove(board, after?.bestMoveUci);
  if (!reply) return null;
  const target = String(record.uci || '').slice(2, 4);
  if (!target) return null;
  if (reply.to !== target) {
    // Chess.com-style en-prise / counter-attacking sacrifice: the mover leaves
    // another piece hanging and the opponent's best reply captures that piece.
    if (!allowEnPrise || !reply.captured) return null;
  }
  const exchangeSquare = reply.to;
  const capturedPieceCp = PIECE_VALUES[reply.captured] ?? 0;
  const afterBalance = optimalCaptureBalance(board, exchangeSquare, record.color, 0);
  if (afterBalance === null) return null;
  return { beforeBalance, afterBalance, sacrificedPieceCp: capturedPieceCp };
}

// Detects declined / poisoned piece sacrifices where the moved piece lands on a
// square the opponent can legally capture with a net material gain (e.g. Greek
// Gift Bh7+ or poisoned Bxd4+ / Bxh6 where the engine declines the capture).
function declinedSacrificeBalance(record) {
  const beforeBalance = materialBalanceCp(record.prevFen);
  if (beforeBalance === null) return null;
  const target = String(record.uci || '').slice(2, 4);
  const from = String(record.uci || '').slice(0, 2);
  if (!target || !from) return null;
  let movedPieceCp = 0;
  let board;
  try {
    const prevBoard = new Chess(record.prevFen);
    const piece = prevBoard.get(from);
    movedPieceCp = piece ? (PIECE_VALUES[piece.type] ?? 0) : 0;
    board = new Chess(record.fen);
  } catch (_error) { return null; }
  const captures = board.moves({ verbose: true }).filter((move) => move.to === target && move.captured);
  if (!captures.length) return null;
  const sign = record.color === 'w' ? 1 : -1;
  let worstDelta = 0;
  for (const capture of captures) {
    let next;
    try {
      next = new Chess(record.fen);
      next.move(capture);
    } catch (_error) { continue; }
    const afterBalance = optimalCaptureBalance(next, target, record.color, 0);
    if (afterBalance === null) continue;
    const delta = sign * (afterBalance - beforeBalance);
    if (delta < worstDelta) worstDelta = delta;
  }
  if (worstDelta >= 0) return null;
  return { sacrificeCp: -worstDelta, sacrificedPieceCp: movedPieceCp };
}

// Scans all legal opponent captures of friendly pieces worth >= minPieceCp on
// record.fen (not only the destination square) and returns the largest minimax
// SEE material loss relative to beforeBalance. Catches counter-attacking,
// desperado, and pawn-move sacrifices that leave a minor/major piece en prise
// even when the engine's best reply declines the capture.
function declinedEnPrisePieceSacrifice(record, minPieceCp = 300) {
  const beforeBalance = materialBalanceCp(record.prevFen);
  if (beforeBalance === null) return null;
  const playedBalance = materialBalanceCp(record.fen);
  const target = String(record.uci || '').slice(2, 4);
  let board;
  try { board = new Chess(record.fen); } catch (_error) { return null; }
  const captures = board.moves({ verbose: true })
    .filter((move) => move.captured && (PIECE_VALUES[move.captured] ?? 0) >= minPieceCp);
  if (!captures.length) return null;
  const squares = [...new Set(captures.map((move) => move.to))];
  const sign = record.color === 'w' ? 1 : -1;
  let best = null;
  for (const square of squares) {
    let worstDelta = 0;
    let worstPostDelta = 0;
    for (const capture of captures) {
      if (capture.to !== square) continue;
      let next;
      try {
        next = new Chess(record.fen);
        next.move(capture);
      } catch (_error) { continue; }
      const afterBalance = optimalCaptureBalance(next, square, record.color, 0);
      if (afterBalance === null) continue;
      const delta = sign * (afterBalance - beforeBalance);
      if (delta < worstDelta) worstDelta = delta;
      if (playedBalance !== null) {
        const postDelta = sign * (afterBalance - playedBalance);
        if (postDelta < worstPostDelta) worstPostDelta = postDelta;
      }
    }
    const sacrificeCp = -worstDelta;
    if (sacrificeCp > (best?.sacrificeCp || 0)) {
      const piece = board.get(square);
      best = {
        square,
        sacrificeCp,
        postSacrificeCp: -worstPostDelta,
        sacrificedPieceCp: piece ? (PIECE_VALUES[piece.type] ?? 0) : 0,
        isMovedTo: square === target
      };
    }
  }
  return best;
}

// Mover-perspective static material balance (positive = mover ahead).
function moverMaterialAdvantageCp(fen, moverColor) {
  const whiteBal = materialBalanceCp(fen);
  if (whiteBal === null) return null;
  return moverColor === 'w' ? whiteBal : -whiteBal;
}

// Checks whether a friendly piece on `square` was already hanging BEFORE the
// played move (by flipping the side to move on prevFen) and whether moving that
// piece away offered any retreat square that reduced its SEE loss. Used to
// distinguish genuine indirect sacrifices from already-trapped/doomed pieces.
function hangingPieceStatusBeforeMove(prevFen, square, moverColor) {
  const beforeBalance = materialBalanceCp(prevFen);
  if (beforeBalance === null || !square) return { prevHangCp: 0, hadSafeRetreat: true, hadForkSafeRetreat: true };
  const oppColor = moverColor === 'w' ? 'b' : 'w';
  const sign = moverColor === 'w' ? 1 : -1;
  let prevHangCp = 0;
  try {
    const parts = String(prevFen).split(' ');
    if (parts.length >= 4) {
      parts[1] = oppColor;
      parts[3] = '-';
      const flipped = new Chess(parts.join(' '));
      if (!flipped.inCheck()) {
        const oppCaps = flipped.moves({ verbose: true }).filter((move) => move.to === square && move.captured);
        for (const capture of oppCaps) {
          const next = new Chess(flipped.fen());
          next.move(capture);
          const afterBal = optimalCaptureBalance(next, square, moverColor, 0);
          if (afterBal === null) continue;
          const loss = -sign * (afterBal - beforeBalance);
          if (loss > prevHangCp) prevHangCp = loss;
        }
      }
    }
  } catch (_error) {
    return { prevHangCp: 0, hadSafeRetreat: true, hadForkSafeRetreat: true };
  }
  if (prevHangCp < 100) return { prevHangCp: 0, hadSafeRetreat: true, hadForkSafeRetreat: true };

  let hadSafeRetreat = false;
  let hadForkSafeRetreat = false;
  try {
    const prevBoard = new Chess(prevFen);
    const retreats = prevBoard.moves({ verbose: true }).filter((move) => move.from === square);
    for (const retreat of retreats) {
      const next = new Chess(prevFen);
      next.move(retreat);
      const allOppCaps = next.moves({ verbose: true }).filter((move) => move.captured);
      let worstRetreatLoss = 0;
      let worstAnyLoss = 0;
      for (const capture of allOppCaps) {
        const afterCap = new Chess(next.fen());
        afterCap.move(capture);
        const afterBal = optimalCaptureBalance(afterCap, capture.to, moverColor, 0);
        if (afterBal === null) continue;
        const loss = -sign * (afterBal - beforeBalance);
        if (capture.to === retreat.to && loss > worstRetreatLoss) worstRetreatLoss = loss;
        if (loss > worstAnyLoss) worstAnyLoss = loss;
      }
      if (worstRetreatLoss < prevHangCp) hadSafeRetreat = true;
      if (worstAnyLoss < prevHangCp) hadForkSafeRetreat = true;
      if (hadSafeRetreat && hadForkSafeRetreat) break;
    }
  } catch (_error) {
    hadSafeRetreat = true;
    hadForkSafeRetreat = true;
  }
  return { prevHangCp, hadSafeRetreat, hadForkSafeRetreat };
}

// Finds the opponent's worst SEE capture on `sacSquare` after the played move,
// then computes the mover's maximum immediate SEE counter-capture gain on any
// OTHER square. Separates genuine sacrifices from mutual-hanging trades, simple
// pins/overloads, and 1-move discovered-check queen grabs.
function bestCounterCaptureAfterSacrifice(record, sacSquare) {
  const beforeBalance = materialBalanceCp(record?.prevFen);
  if (beforeBalance === null || !sacSquare || !record?.fen) return 0;
  const sign = record.color === 'w' ? 1 : -1;
  let board;
  try { board = new Chess(record.fen); } catch (_error) { return 0; }
  const oppCaps = board.moves({ verbose: true }).filter((move) => move.to === sacSquare && move.captured);
  if (!oppCaps.length) return 0;

  let worstDelta = 0;
  let worstAfterTakeFen = null;
  for (const capture of oppCaps) {
    let next;
    try {
      next = new Chess(record.fen);
      next.move(capture);
    } catch (_error) { continue; }
    const afterBal = optimalCaptureBalance(next, sacSquare, record.color, 0);
    if (afterBal === null) continue;
    const delta = sign * (afterBal - beforeBalance);
    if (delta < worstDelta) {
      worstDelta = delta;
      worstAfterTakeFen = next.fen();
    }
  }
  if (!worstAfterTakeFen) return 0;

  let maxCounterGain = 0;
  try {
    const afterTakeBoard = new Chess(worstAfterTakeFen);
    const baseBalance = materialBalanceCp(worstAfterTakeFen);
    if (baseBalance === null) return 0;
    const moverCaps = afterTakeBoard.moves({ verbose: true })
      .filter((move) => move.captured && move.to !== sacSquare);
    for (const counter of moverCaps) {
      let next;
      try {
        next = new Chess(worstAfterTakeFen);
        next.move(counter);
      } catch (_error) { continue; }
      const afterBal = optimalCaptureBalance(next, counter.to, record.color, 0);
      if (afterBal === null) continue;
      const gain = sign * (afterBal - baseBalance);
      if (gain > maxCounterGain) maxCounterGain = gain;
    }
  } catch (_error) {
    return 0;
  }
  return maxCounterGain;
}

// True when the played move plus the engine's best reply and the resulting
// forced recapture sequence loses the mover at least `minimumCp` of net
// material. Trades, recaptures and defended pieces net to zero or a gain and
// do not count. Long-term or positional sacrifices remain undetected; that is
// a deliberate limitation, documented in move-classification.md.
function materialSacrificedThroughBestReply(record, after, minimumCp = BRILLIANT_CONFIG.minimumSacrificeCp, options = {}) {
  const minPieceCp = Number(options.minMovedPieceCp || 0);
  const sequence = captureSequenceBalance(record, after, options);
  if (sequence) {
    const moverDelta = (record.color === 'w' ? 1 : -1) * (sequence.afterBalance - sequence.beforeBalance);
    if (moverDelta <= -minimumCp && (!minPieceCp || sequence.sacrificedPieceCp >= minPieceCp)) {
      return true;
    }
  }
  if (options.allowDeclined) {
    const declined = declinedSacrificeBalance(record);
    const declinedMinCp = Math.max(minimumCp, Number(options.declinedMinimumCp || 200));
    if (declined && declined.sacrificeCp >= declinedMinCp && (!minPieceCp || declined.sacrificedPieceCp >= minPieceCp)) {
      return true;
    }
  }
  return false;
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

// Static-exchange-aware net material lost through the opponent's engine-best
// reply (profile path only; keeps legacy materialLostThroughBestReply frozen).
// Resolves recaptures on the reply's capture square via optimalCaptureBalance
// so equal piece trades do not falsely block Miss or trigger hungMaterial.
function netMaterialLostThroughBestReply(record, after) {
  const beforeBalance = materialBalanceCp(record.prevFen);
  if (beforeBalance === null) return null;
  const playedBalance = materialBalanceCp(record.fen);
  if (playedBalance === null) return null;
  let afterBalance = playedBalance;
  try {
    const board = new Chess(record.fen);
    const reply = playUciMove(board, after?.bestMoveUci);
    if (reply) {
      afterBalance = reply.captured
        ? optimalCaptureBalance(board, reply.to, record.color, 0)
        : materialBalanceCp(board.fen());
    }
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

function boardPositionKey(fen) {
  if (!fen) return '';
  return String(fen).split(' ').slice(0, 4).join(' ');
}

// True when record.fen repeats an earlier board position in the game (4-field
// FEN key: pieces, side to move, castling rights, en passant). Prevents
// perpetual-check / repetition loops from being labeled Brilliant.
function isRepeatedBoardPosition(record, index, records) {
  if (!record?.fen || !Array.isArray(records) || index <= 0) return false;
  if (records.length <= index || records[index] !== record) return false;
  const targetKey = boardPositionKey(record.fen);
  if (!targetKey) return false;
  if (records[0]?.prevFen && boardPositionKey(records[0].prevFen) === targetKey) return true;
  for (let i = 0; i < index; i += 1) {
    const prior = records[i];
    if (prior && prior !== record && prior.fen && boardPositionKey(prior.fen) === targetKey) return true;
  }
  return false;
}

// Brilliant is not for obvious bookkeeping: recaptures, forced captures,
// mate-in-one and promotion are all excluded. Only-move precedence normally
// absorbs the one-legal-move cases, but the explicit guard keeps this rule
// self-contained for callers that use the Brilliant helper directly.
function isObviousBrilliant(record, index, records, legalMoveCount, options = {}) {
  if (!options.allowSacrificialRecapture && isRecapture(record, index, records)) return true;
  if (!options.allowSacrificialPromotion && (String(record.uci || '').length >= 5 || /=/.test(String(record.san || '')))) return true;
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
function brilliantSound(record, before, top, alternatives, beforeCp, maxWinProbabilityGap = BRILLIANT_CONFIG.maxWinProbabilityGap, options = {}) {
  const slope = options.unscaledSoundness ? 1 : (options.slopeMultiplier ?? 1);
  const lines = alternatives.filter((alternative) =>
    alternative && alternative.bestMoveUci && Number.isFinite(alternative.rawCp));
  if (lines.length < BRILLIANT_CONFIG.minMultiPvLines) return false;
  const bestWin = expectedScore(beforeCp, record.color, slope);
  const winAfter = options.unscaledSoundness && Number.isFinite(options.winAfterUnscaled)
    ? options.winAfterUnscaled
    : options.winAfter;
  const winDrop = Number.isFinite(winAfter) ? Math.max(0, bestWin - winAfter) : 0;
  if (top) {
    if (options.maxWinDropSlack !== undefined && Number.isFinite(winAfter) && winDrop > maxWinProbabilityGap + options.maxWinDropSlack) {
      return false;
    }
    return true;
  }
  const played = lines.find((alternative) => alternative.bestMoveUci === record.uci);
  if (played) {
    const playedWin = expectedScore(played.rawCp, record.color, slope);
    const lineGap = Math.max(0, bestWin - playedWin);
    const effectiveGap = options.strictLineGap
      ? lineGap
      : (Number.isFinite(winAfter) ? Math.min(lineGap, winDrop) : lineGap);
    if (effectiveGap > maxWinProbabilityGap) return false;
    if (options.maxWinDropSlack !== undefined && Number.isFinite(winAfter) && winDrop > maxWinProbabilityGap + options.maxWinDropSlack) {
      return false;
    }
    return true;
  }
  if (options.allowWinDropSoundness && Number.isFinite(winAfter)) {
    return winDrop <= maxWinProbabilityGap;
  }
  return false;
}

function secondBestWinGap(record, before, beforeCp, alternatives, slopeMultiplier = 1) {
  const valid = alternatives.filter((alternative) =>
    alternative && alternative.bestMoveUci && alternative.bestMoveUci !== before?.bestMoveUci && Number.isFinite(alternative.rawCp));
  if (!valid.length) return 1;
  const secondCp = valid
    .map((alternative) => (record.color === 'w' ? alternative.rawCp : -alternative.rawCp))
    .sort((left, right) => right - left)[0];
  const secondWhiteCp = record.color === 'w' ? secondCp : -secondCp;
  return Math.max(0, expectedScore(beforeCp, record.color, slopeMultiplier) - expectedScore(secondWhiteCp, record.color, slopeMultiplier));
}

// Identifies which of the 5 Chessigma Brilliant Benchmark sacrifice shapes a
// move creates: 'direct', 'exchange', 'declined', 'indirect', or 'mate-net'.
// Returns null when no genuine material sacrifice is present.
function classifySacrificeShape(record, after, options = {}) {
  const minPieceCp = Number(options.minMovedPieceCp || 300);
  const directMinCp = Number.isFinite(options.directMinorSacrificeCp) ? options.directMinorSacrificeCp : 100;
  const minSacCp = Number.isFinite(options.minimumSacrificeCp) ? options.minimumSacrificeCp : BRILLIANT_CONFIG.minimumSacrificeCp;
  const target = String(record?.uci || '').slice(2, 4);
  const from = String(record?.uci || '').slice(0, 2);
  if (!target || !from || !record?.prevFen || !record?.fen) return null;

  let prevBoard;
  let nextBoard;
  try {
    prevBoard = new Chess(record.prevFen);
    nextBoard = new Chess(record.fen);
  } catch (_error) {
    return null;
  }

  const movedPiece = prevBoard.get(from);
  const movedPieceCp = movedPiece ? (PIECE_VALUES[movedPiece.type] ?? 0) : 0;
  const inCheckBefore = prevBoard.inCheck();

  const sac = declinedEnPrisePieceSacrifice(record, minPieceCp);
  if (!sac) return null;
  if (inCheckBefore && !sac.isMovedTo) return null;

  const capturedOnTarget = Boolean(record.captured || prevBoard.get(target));
  const requiredLoss = sac.isMovedTo
    ? directMinCp
    : (capturedOnTarget ? minSacCp : Math.max(minSacCp, 200));
  if (sac.sacrificeCp < requiredLoss) return null;

  const replyUci = String(after?.bestMoveUci || '');
  const replyCapturesSac = replyUci.length >= 4 && replyUci.slice(2, 4) === sac.square;

  if (options.isMateSacrificeWindow) {
    return { ...sac, shape: 'mate-net', movedPieceCp };
  }
  if (!sac.isMovedTo) {
    return { ...sac, shape: 'indirect', movedPieceCp };
  }
  if (sac.sacrificedPieceCp === 500 && sac.sacrificeCp >= 180 && sac.sacrificeCp <= 260) {
    return { ...sac, shape: 'exchange', movedPieceCp };
  }
  if (!replyCapturesSac) {
    return { ...sac, shape: 'declined', movedPieceCp };
  }
  return { ...sac, shape: 'direct', movedPieceCp };
}

// Restraint helper: checks whether a safe non-sacrificial alternative exists in
// MultiPV that keeps the position overwhelmingly won. Prevents stamping
// Brilliant on flashy sacrifices when a quiet move is equally crushing.
function hasSafeCrushingAlternative(
  record,
  before,
  alternatives,
  winBefore,
  alt2GapWin,
  {
    isMateSacrificeWindow = false,
    safeAlt = DEFAULT_SAFE_ALT,
    slopeMultiplier = 1,
    top = true,
    requireTopForNonMate = false,
    matBeforeCp = null,
    requireMaterialAdvantage = false,
    allowCrushingNonQueen = false,
    sacrificedPieceCp = 0
  } = {}
) {
  const minWinBefore = safeAlt?.minWinBefore ?? DEFAULT_SAFE_ALT.minWinBefore;
  const maxGapWin = safeAlt?.maxGapWin ?? DEFAULT_SAFE_ALT.maxGapWin;
  const minSecondWin = safeAlt?.minSecondWin ?? DEFAULT_SAFE_ALT.minSecondWin;
  const crushingNonQueenEqualMat = !isMateSacrificeWindow
    && allowCrushingNonQueen
    && top
    && matBeforeCp !== null && matBeforeCp >= 0
    && sacrificedPieceCp < 900
    && winBefore >= 0.92
    && alt2GapWin <= 0.015;
  if (!isMateSacrificeWindow && !crushingNonQueenEqualMat) {
    if (requireTopForNonMate && !top) return false;
    if (requireMaterialAdvantage && (matBeforeCp === null || matBeforeCp < 100)) return false;
    if (winBefore < minWinBefore || alt2GapWin > maxGapWin) return false;
  }
  const valid = (alternatives || []).filter((alt) =>
    alt && alt.bestMoveUci && alt.bestMoveUci !== record.uci && Number.isFinite(alt.rawCp));
  if (!valid.length) return false;
  const sign = record.color === 'w' ? 1 : -1;
  const secondBest = valid
    .map((alt) => ({ alt, playerCp: sign * alt.rawCp, win: expectedScore(alt.rawCp, record.color, slopeMultiplier) }))
    .sort((a, b) => b.playerCp - a.playerCp)[0];
  if (!secondBest) return false;
  if (isMateSacrificeWindow) {
    // Inside a mate window, only reject if a safe non-sacrificial alternative ALSO delivers forced mate.
    if (secondBest.playerCp < 9000) return false;
  } else if (crushingNonQueenEqualMat) {
    if (secondBest.win < 0.91) return false;
  } else if (secondBest.win < minSecondWin) {
    return false;
  }
  try {
    const board = new Chess(record.prevFen);
    const played = playUciMove(board, secondBest.alt.bestMoveUci);
    if (!played) return false;
    const altRecord = {
      ...record,
      uci: secondBest.alt.bestMoveUci,
      san: played.san,
      fen: board.fen()
    };
    const altSac = declinedEnPrisePieceSacrifice(altRecord, 300);
    // If the alternative leaves no significant piece hanging, it is a safe winning move.
    return !altSac || altSac.sacrificeCp < 150;
  } catch (_error) {
    return false;
  }
}

function brilliantEligible({
  record,
  index,
  records,
  before,
  after,
  beforeCp,
  afterCp,
  winBefore,
  winAfter,
  top,
  alternatives,
  baseSound,
  config = BRILLIANT_CONFIG,
  safeAlt = DEFAULT_SAFE_ALT,
  slopeMultiplier = 1,
  playerElo = null
}) {
  const maxWinBefore = config.maxWinPercentBefore ?? BRILLIANT_CONFIG.maxWinPercentBefore;
  const minWinAfter = config.minWinPercentAfter ?? BRILLIANT_CONFIG.minWinPercentAfter;
  const maxWinGap = config.maxWinProbabilityGap ?? BRILLIANT_CONFIG.maxWinProbabilityGap;
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  const winBeforeUnscaled = expectedScore(beforeCp, record.color, 1);
  const winAfterUnscaled = expectedScore(afterCp, record.color, 1);
  const winDropUnscaled = Math.max(0, winBeforeUnscaled - winAfterUnscaled);
  const upgradedPath = config.filterCounterCapture === true;
  const effectiveElo = Number.isFinite(Number(playerElo)) ? Number(playerElo) : 1500;
  const matBeforeCp = record.prevFen ? moverMaterialAdvantageCp(record.prevFen, record.color) : null;

  const isMateSacrificeWindow = config.allowMateSacrifice === true
    && beforePlayerCp >= 9000
    && afterPlayerCp >= 9000;
  const effectiveWinAfter = upgradedPath ? winAfterUnscaled : winAfter;
  if (effectiveWinAfter < minWinAfter) return false;

  const minSacCp = isMateSacrificeWindow ? 200 : BRILLIANT_CONFIG.minimumSacrificeCp;
  const replyUci = String(after?.bestMoveUci || '');
  // On the upgraded chesscom profile, resolve the sacrifice shape once up front
  // so Gate 1/3/4 can distinguish genuine sacrifices (direct Queen risks,
  // sacrificial promotions, king piece-capture indirect sacrifices) from noise.
  const preSac = upgradedPath && config.detectAnyEnPriseSacrifice === true
    ? classifySacrificeShape(record, after, {
      minMovedPieceCp: Number(config.minMovedPieceCp || 300),
      directMinorSacrificeCp: Number.isFinite(config.directMinorSacrificeCp) ? config.directMinorSacrificeCp : 200,
      minimumSacrificeCp: minSacCp,
      isMateSacrificeWindow
    })
    : null;
  if (upgradedPath && config.detectAnyEnPriseSacrifice === true && !preSac) return false;
  const preAccepted = Boolean(preSac?.square && replyUci.length >= 4 && replyUci.slice(2, 4) === preSac.square);

  // Winning-position indirect sacrifices keep an overwhelming advantage even
  // with a slightly larger win% gap vs #1.
  const effectiveMaxWinGap = upgradedPath && preSac && !preSac.isMovedTo && winAfterUnscaled >= 0.72
    ? Math.max(maxWinGap, effectiveElo < 1000 ? 0.088 : 0.070)
    : maxWinGap;

  const soundBase = baseSound
    || (config.allowWinDropSoundness === true && Math.max(0, (upgradedPath ? winBeforeUnscaled : winBefore) - effectiveWinAfter) <= effectiveMaxWinGap)
    || (upgradedPath && alternatives.some((alt) => alt && alt.bestMoveUci === record.uci && Number.isFinite(alt.rawCp)))
    || isMateSacrificeWindow;
  if (!soundBase) return false;

  if (!isMateSacrificeWindow) {
    if (upgradedPath) {
      // Gate 4 ("Fight, or victory lap?"): up a full piece (+300 cp) and winning
      // is a victory lap unless the offered piece puts the material lead back on
      // the line (direct Queen sacrifice while up < 500 cp, or low-Elo indirect
      // Rook sacrifice while up < 400 cp).
      const putsLeadOnTheLine = Boolean(preSac) && matBeforeCp !== null && (
        (preSac.isMovedTo && preSac.sacrificedPieceCp >= 900 && matBeforeCp < 500)
        || (!preSac.isMovedTo && preSac.sacrificedPieceCp >= 500 && matBeforeCp < 400 && effectiveElo < 1000)
      );
      if (!putsLeadOnTheLine && matBeforeCp !== null && config.maxMaterialAdvantageCp > 0
        && matBeforeCp >= config.maxMaterialAdvantageCp
        && winBeforeUnscaled >= (config.maxMaterialAdvantageWinBefore ?? 0.85)) {
        return false;
      }
      if (matBeforeCp !== null && config.maxHeavyMaterialAdvantageCp > 0
        && matBeforeCp >= config.maxHeavyMaterialAdvantageCp
        && winBeforeUnscaled >= (config.maxHeavyMaterialAdvantageWinBefore ?? 0.80)) {
        return false;
      }
      // Rating-adaptive already-winning ceiling applies when already ahead in material
      // so equal-material high-eval tactical sacrifices (e.g. Bc7+ / Nxe6+ / f6) survive.
      if (!putsLeadOnTheLine && (matBeforeCp === null || matBeforeCp > 0) && winBefore > maxWinBefore) {
        return false;
      }
    } else if (winBefore > maxWinBefore) {
      return false;
    }
  } else if (upgradedPath && !top && afterPlayerCp <= beforePlayerCp) {
    // Reject slower non-top mates inside a forced mate window.
    return false;
  }

  let legalMoveCount = null;
  let prevBoard = null;
  let inCheckAfter = false;
  try {
    prevBoard = new Chess(record.prevFen);
    legalMoveCount = prevBoard.moves().length;
    inCheckAfter = new Chess(record.fen).inCheck();
  } catch (_error) { /* legacy record */ }
  // Gate 1 (Choice): forced single legal move, repetitions, or obvious bookkeeping never gets Brilliant.
  if (legalMoveCount === 1) return false;
  if (upgradedPath && isRepeatedBoardPosition(record, index, records)) return false;
  const allowSacrificialPromotion = Boolean(
    upgradedPath && preSac && preSac.isMovedTo && preAccepted && preSac.sacrificeCp >= 100
  );
  if (isObviousBrilliant(record, index, records, legalMoveCount, {
    allowSacrificialRecapture: upgradedPath,
    allowSacrificialPromotion
  })) return false;
  if (config.excludeKingMoves === true && prevBoard) {
    const movedPiece = prevBoard.get(String(record.uci || '').slice(0, 2));
    if (movedPiece?.type === 'k' && !/^O-O/.test(String(record.san || ''))) {
      const targetSq = String(record.uci || '').slice(2, 4);
      const capturedPiece = targetSq ? prevBoard.get(targetSq) : null;
      const capturedCp = capturedPiece ? (PIECE_VALUES[capturedPiece.type] ?? 0) : 0;
      const allowKingIndirectCapture = Boolean(upgradedPath && capturedCp >= 300 && preSac && !preSac.isMovedTo);
      if (!allowKingIndirectCapture) return false;
    }
  }
  // Gate 3 (Soundness): near-top engine move backed by MultiPV.
  if (!isMateSacrificeWindow && !brilliantSound(record, before, top, alternatives, beforeCp, effectiveMaxWinGap, {
    allowWinDropSoundness: config.allowWinDropSoundness === true,
    winAfter,
    winAfterUnscaled,
    slopeMultiplier,
    unscaledSoundness: upgradedPath,
    strictLineGap: upgradedPath,
    ...(upgradedPath ? { maxWinDropSlack: 0.04 } : {})
  })) return false;
  if (isMateSacrificeWindow) {
    const validLines = alternatives.filter((alt) => alt && alt.bestMoveUci && Number.isFinite(alt.rawCp));
    if (validLines.length < BRILLIANT_CONFIG.minMultiPvLines) return false;
  }

  const alt2GapWin = secondBestWinGap(record, before, beforeCp, alternatives, upgradedPath ? 1 : slopeMultiplier);
  if (upgradedPath) {
    if (config.deadDrawMinAltGap > 0 && Math.abs(beforePlayerCp) <= 10 && Math.abs(afterPlayerCp) <= 10 && alt2GapWin <= config.deadDrawMinAltGap) {
      return false;
    }
  } else if (config.deadDrawMinAltGap > 0 && winAfter <= 0.52 && winBefore >= 0.46 && alt2GapWin < config.deadDrawMinAltGap) {
    return false;
  }

  // Gate 4 (Restraint): reject sacrifices when an equally crushing safe alternative (or safe mate) exists.
  // Direct Queen-sacrifice checks (e.g. Qxc6+, Qc1+, Qxe1+) skip non-mate safe-alternative suppression.
  const isDirectQueenCheck = Boolean(!isMateSacrificeWindow && upgradedPath && preSac && preSac.isMovedTo && preSac.sacrificedPieceCp >= 900 && inCheckAfter);
  if (!isDirectQueenCheck && hasSafeCrushingAlternative(record, before, alternatives, upgradedPath ? winBeforeUnscaled : winBefore, alt2GapWin, {
    isMateSacrificeWindow,
    safeAlt,
    slopeMultiplier: upgradedPath ? 1 : slopeMultiplier,
    top,
    requireTopForNonMate: upgradedPath,
    matBeforeCp,
    requireMaterialAdvantage: upgradedPath,
    allowCrushingNonQueen: upgradedPath,
    sacrificedPieceCp: preSac?.sacrificedPieceCp ?? 0
  })) {
    return false;
  }
  // Gate 2 (Five Sacrifice Shapes: direct, exchange, declined, indirect, mate-net).
  if (config.detectAnyEnPriseSacrifice === true) {
    const sac = preSac || classifySacrificeShape(record, after, {
      minMovedPieceCp: Number(config.minMovedPieceCp || 300),
      directMinorSacrificeCp: Number.isFinite(config.directMinorSacrificeCp) ? config.directMinorSacrificeCp : 200,
      minimumSacrificeCp: minSacCp,
      isMateSacrificeWindow
    });
    if (!sac) return false;

    const accepted = Boolean(sac.square && replyUci.length >= 4 && replyUci.slice(2, 4) === sac.square);

    const targetSq = String(record.uci || '').slice(2, 4);
    const capturedOnTarget = Boolean(record.captured || (prevBoard && targetSq && prevBoard.get(targetSq)));

    // Consecutive-brilliant continuation guard: a non-top or shallow 1-pawn
    // indirect follow-up immediately after the same side already played a
    // Brilliant move is a continuation of the first sacrifice, not a second.
    if (upgradedPath && !sac.isMovedTo && index >= 2 && records?.[index - 2]?.classification?.type === 'brilliant'
      && (!top || sac.sacrificeCp < 200)) {
      return false;
    }

    // Intermediate+ non-top declined sacrifice with weak advantage and material drop.
    if (upgradedPath && !top && !accepted && winDropUnscaled >= 0.035 && winBeforeUnscaled < 0.65 && effectiveElo >= 1400) {
      return false;
    }

    // Doomed/trapped/forked indirect piece check: leaving an already-trapped
    // piece (or quietly retreating the higher-value piece out of a fork while
    // abandoning a forked piece that has no fork-safe retreat) is not a sacrifice.
    let prevHangCp = 0;
    if (!sac.isMovedTo && config.excludeDoomedIndirect === true) {
      const hangStatus = hangingPieceStatusBeforeMove(record.prevFen, sac.square, record.color);
      prevHangCp = hangStatus.prevHangCp;
      if (prevHangCp >= 100 && !hangStatus.hadSafeRetreat) return false;
      if (upgradedPath && prevHangCp >= 100 && !hangStatus.hadForkSafeRetreat && !capturedOnTarget) return false;
    }

    // Cross-square counter-capture & pin/overload/discovered-check-capture filter.
    if (config.filterCounterCapture === true) {
      const counterCapCp = bestCounterCaptureAfterSacrifice(record, sac.square);
      if (!sac.isMovedTo) {
        const effectiveIndirectSacCp = accepted && Number.isFinite(sac.postSacrificeCp)
          ? Math.max(sac.sacrificeCp, sac.postSacrificeCp)
          : sac.sacrificeCp;
        if (prevHangCp >= 100) {
          if (counterCapCp > effectiveIndirectSacCp) return false;
          if (counterCapCp >= 300 && counterCapCp >= effectiveIndirectSacCp) return false;
        } else if (!top && counterCapCp >= 300 && winBeforeUnscaled >= 0.85) {
          return false;
        }
      } else {
        // Answering check with a direct capture where an immediate counter-capture
        // restores material is a forced trade out of check, not a sacrifice.
        if (prevBoard?.inCheck() && capturedOnTarget && sac.sacrificeCp - counterCapCp < 100) {
          return false;
        }
        // Declined recapture where capturing back immediately loses the opponent's
        // Queen for at most a minor piece (pinned defender, >= 600 cp net SEE gain)
        // and the best reply doesn't capture any piece.
        if (!accepted && counterCapCp >= 600) {
          const prevRec = records?.[index - 1];
          const prevWasCapture = Boolean(prevRec && (prevRec.captured || /x/.test(String(prevRec.san || ''))));
          const isRecaptureOnTarget = Boolean(
            prevWasCapture && prevRec.color !== record.color && String(prevRec.uci || '').slice(2, 4) === targetSq
          );
          if (isRecaptureOnTarget) {
            let replyCapturesPiece = false;
            try {
              if (replyUci.length >= 4) {
                const targetPiece = new Chess(record.fen).get(replyUci.slice(2, 4));
                replyCapturesPiece = Boolean(targetPiece && (PIECE_VALUES[targetPiece.type] ?? 0) >= 300);
              }
            } catch (_error) { /* ignore malformed FEN */ }
            if (!replyCapturesPiece) return false;
          }
        }
        // Accepted direct Rook move that immediately wins an enemy Rook back is a Rook swap.
        if (accepted && sac.sacrificedPieceCp === 500 && sac.sacrificeCp >= 300 && counterCapCp >= 500) {
          return false;
        }
        // Thin 1-pawn direct sacrifices: reject declined pins and non-top declined sacrifices.
        if (config.filterThinDeclinedSacrifice === true && sac.sacrificeCp < 200) {
          if (!accepted && counterCapCp >= 200) return false;
          if (!accepted && !top) return false;
        }
        // Declined minor/rook pin or overload winning a major piece immediately upon capture.
        const decMinElo = config.immediateCounterCaptureMinElo ?? 1000;
        if (!accepted && sac.sacrificeCp <= 300 && counterCapCp >= sac.sacrificeCp + 200 && effectiveElo >= decMinElo) {
          return false;
        }
        // Accepted 1-move discovered-check capture immediately winning a queen (preserves quiet deflections like 14. Nd5).
        const accMinElo = config.discoveredCheckCaptureMinElo ?? 1400;
        if (accepted && counterCapCp >= sac.sacrificeCp + 400 && effectiveElo >= accMinElo) {
          if (inCheckAfter && capturedOnTarget) return false;
        }
      }
    }

    if (sac.isMovedTo && sac.sacrificeCp < 200 && config.directMinorMinAltGap > 0 && alt2GapWin < config.directMinorMinAltGap) {
      return false;
    }
    if (!sac.isMovedTo && config.enPriseDeclinedMinAltGap > 0) {
      let replyTakes = false;
      try {
        if (replyUci.length >= 4) {
          replyTakes = Boolean(new Chess(record.fen).get(replyUci.slice(2, 4)));
        }
      } catch (_error) { /* ignore malformed FEN */ }
      if (!replyTakes && alt2GapWin < config.enPriseDeclinedMinAltGap) return false;
    }
    return true;
  }
  return materialSacrificedThroughBestReply(record, after, minSacCp, {
    allowEnPrise: config.detectEnPrise === true,
    allowDeclined: config.detectDeclinedSacrifice === true,
    declinedMinimumCp: 200,
    minMovedPieceCp: config.minMovedPieceCp
  });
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
  if (evaluation && evaluation.mate !== undefined && evaluation.mate !== null) return true;
  return /#\s*-?M|mate/i.test(String(evaluation?.score || ''));
}

// Expected points with WintrChess's 0.0035 centipawn gradient, mover view.
function expectedPointsForPlayer(whiteCp, color, slopeMultiplier = 1) {
  const slope = Number.isFinite(slopeMultiplier) && slopeMultiplier > 0 ? slopeMultiplier : 1;
  const white = 1 / (1 + Math.exp(-0.0035 * slope * whiteCp));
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

// A capture is a trivial free blunder-grab when the opponent just moved that
// piece onto the capture square and has no legal recapture (excluding checks).
function isTrivialFreeGrab(record, index, records) {
  if (!isFreeCapture(record)) return false;
  if (/[+#]/.test(String(record.san || ''))) return false;
  const prev = records?.[index - 1];
  if (!prev || prev.color === record.color) return false;
  const prevTo = String(prev.uci || '').slice(2, 4);
  const recTo = String(record.uci || '').slice(2, 4);
  return Boolean(prevTo && prevTo === recTo);
}

// Great gate adapted from WintrChess critical.ts, Chesskit perfect move, and
// Chess.com Game Review's only-good-move & game-outcome turning-point criteria.
function greatEligible({
  record,
  index,
  records,
  before,
  after,
  beforeCp,
  afterCp,
  winBefore,
  winAfter,
  top,
  resolved,
  greatConfig,
  slopeMultiplier = 1,
  alternatives
}) {
  const cfg = greatConfig || resolved.great;
  if (!cfg || !top) return false;
  if (cfg.excludeRecapture && isRecapture(record, index, records)) return false;
  if (isTrivialFreeGrab(record, index, records)) return false;
  if (cfg.excludeForcedSingleMove) {
    try {
      if (record.prevFen && new Chess(record.prevFen).moves().length <= 1) return false;
    } catch (_error) { /* ignore malformed FEN */ }
  }
  const second = alternatives
    .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
    .map((alternative) => (record.color === 'w' ? alternative.rawCp : -alternative.rawCp))
    .sort((left, right) => right - left)[0];
  if (!Number.isFinite(second)) return false;
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const mateBefore = isMateEvaluation(before, beforeCp);
  const mateAfter = isMateEvaluation(after, afterCp);
  if (mateBefore || mateAfter) {
    if (!cfg.allowMateFind) return false;
    // Sole forced-mate find: mover has forced mate and 2nd-best line does not.
    if (beforePlayerCp >= 9000 && second < 9000) {
      const secondLineLoss = Math.max(
        0,
        expectedPointsForPlayer(beforeCp, record.color, slopeMultiplier)
          - expectedPointsForPlayer(record.color === 'w' ? second : -second, record.color, slopeMultiplier)
      );
      return secondLineLoss >= cfg.secondLineExpectedPointsLoss;
    }
    // Sole mate-saving defense: best move survives while 2nd-best allows forced mate.
    if (beforePlayerCp > -9000 && second <= -9000) return true;
    return false;
  }
  if (cfg.maxWinPercentBefore !== undefined && winBefore > cfg.maxWinPercentBefore) {
    return false;
  }
  if (cfg.minWinPercentAfter !== undefined && winAfter < cfg.minWinPercentAfter) {
    return false;
  }
  const secondWhiteCp = record.color === 'w' ? second : -second;
  const secondLineLoss = Math.max(
    0,
    expectedPointsForPlayer(beforeCp, record.color, slopeMultiplier)
      - expectedPointsForPlayer(secondWhiteCp, record.color, slopeMultiplier)
  );
  const secondWinProb = expectedScore(secondWhiteCp, record.color, slopeMultiplier);
  const playerWinProb = expectedScore(beforeCp, record.color, slopeMultiplier);
  const winGap = (playerWinProb - secondWinProb) * 100;
  if (secondLineLoss >= cfg.secondLineExpectedPointsLoss || winGap > cfg.onlyGoodWinGap) {
    return true;
  }
  // Chess.com Game-Outcome Turning Point: best move saves a lost position into
  // equality or converts an equal position into a clear win when #2 fails to.
  const turningGap = cfg.turningPointWinGap ?? 13.5;
  const savesLostToEqual = playerWinProb >= 0.42 && secondWinProb <= 0.28;
  const turnsEqualToWinning = playerWinProb >= 0.68 && secondWinProb <= 0.54;
  return Boolean(record.prevFen) && (savesLostToEqual || turnsEqualToWinning) && winGap >= turningGap;
}

// Chess.com-style Miss gate: missed forced mate, or missed decisive winning
// opportunity / opponent error without hanging material or walking into mate.
function missEligible({ record, index, records, beforeCp, afterCp, winBefore, winAfter, winDrop, top, after, resolved, materialLost: precomputedMaterialLost }) {
  if (!resolved.miss || top) return false;
  if (allowsMate(record, beforeCp, afterCp)) return false;
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  // Missed forced mate (mover had forced mate and lost it down to a non-crushing
  // evaluation or lost >= 10 win% points, without getting mated in return).
  if (beforePlayerCp >= 9000 && afterPlayerCp < 9000 && afterPlayerCp > -9000
    && (afterPlayerCp < 600 || winDrop >= 10)) {
    return true;
  }
  const materialLost = precomputedMaterialLost !== undefined
    ? precomputedMaterialLost
    : netMaterialLostThroughBestReply(record, after);
  // On synthetic FEN-less fixture rows, materialLost is null; keep Blunder
  // unless it was a missed forced mate above.
  if (materialLost === null || materialLost >= CLASSIFICATION_THRESHOLDS.blunderMaterialLossCp) {
    return false;
  }
  const prev = records?.[index - 1];
  const prevType = prev && prev.color !== record.color ? prev.classification?.type : null;
  const oppErrorTypes = resolved.miss.afterErrorIncludeInaccuracy
    ? ['inaccuracy', 'mistake', 'miss', 'blunder']
    : ['mistake', 'miss', 'blunder'];
  const oppSevereError = oppErrorTypes.includes(prevType);
  const afterErrDrop = resolved.miss.afterErrorMinWinDrop ?? resolved.miss.minWinDrop;
  if (oppSevereError && winBefore >= resolved.miss.afterErrorMinWinPercentBefore && winDrop >= afterErrDrop) {
    return true;
  }
  return winDrop >= resolved.miss.minWinDrop
    && winBefore >= resolved.miss.minWinPercentBefore
    && winAfter >= resolved.miss.minWinPercentAfter;
}

// Opt-in profile path. Same Brilliant rule (with optional profile overrides)
// and same output shape as classifyMove, but the error ladder and book gate
// come from profiles.js and speak in win%-drop percentage points instead of
// centipawns. classifyMove itself is unchanged when no profile argument is supplied.
function classifyMoveWithProfile(record, index, records, before, after, profile = DEFAULT_PROFILE, options = null) {
  const resolved = resolveProfile(profile);
  const playerElo = options?.playerElo ?? record?.playerElo;
  const ratingPolicy = resolveRatingAdjustedPolicy(playerElo, resolved);
  const slopeMultiplier = ratingPolicy.expectedPointsSlopeMultiplier;
  const beforeCp = normalizeScoreToWhite(before, record.prevFen);
  const mateWhiteCp = deliveredMateWhiteCp(record);
  const afterCp = mateWhiteCp === null ? normalizeScoreToWhite(after, record.fen) : mateWhiteCp;
  const winBefore = expectedScore(beforeCp, record.color, slopeMultiplier);
  const winAfter = expectedScore(afterCp, record.color, slopeMultiplier);
  const loss = Math.max(0, winBefore - winAfter);
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  const centipawnLoss = Math.min(MAX_CLASSIFICATION_CPL, Math.max(0, beforePlayerCp - afterPlayerCp));
  // Expected points on WintrChess's own gradient, for profiles that grade in
  // that unit; the win%-drop profiles ignore it.
  const expectedPointLoss = wintrchessPointLoss(beforePlayerCp, afterPlayerCp);
  const hasRealPosition = Boolean(record.prevFen);
  let forcedSingleMove = false;
  if (hasRealPosition && resolved.name === 'chesscom') {
    try {
      forcedSingleMove = new Chess(record.prevFen).moves().length === 1;
    } catch (_error) { /* ignore malformed FEN */ }
  }
  const top = record.uci === before.bestMoveUci || forcedSingleMove;
  const rawAlternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
  const multiPv = extractMultiPvMetrics(record, before, beforeCp);
  const alternatives = multiPv.consistentLines.length ? multiPv.consistentLines : rawAlternatives;
  const sharpness = assessPositionSharpness(record, before, after, beforeCp, afterCp, multiPv);
  // Lichess and WintrChess replace only the three error rungs. Every other
  // label keeps the default ladder's decision, so book, only-move, miss, great
  // and best do not move when the classifier changes.
  if (resolved.errorsOnly) {
    const fallback = classifyMove(record, index, records, before, after);
    if (!['inaccuracy', 'mistake', 'blunder'].includes(fallback.baseType)) {
      return { ...fallback, profile: resolved.name, multiPv, sharpness, decidedState: sharpness.decidedState };
    }
    const value = resolved.metric === 'expectedPoints' ? expectedPointLoss : loss * 100;
    const band = ['blunder', 'mistake', 'inaccuracy'].find((edge) => value >= resolved.edges[edge]) || fallback.baseType;
    return { ...fallback, profile: resolved.name, type: band, baseType: band, multiPv, sharpness, decidedState: sharpness.decidedState };
  }
  const alternativeGaps = alternatives
    .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
    .map((alternative) => Math.max(0, beforePlayerCp - (record.color === 'w' ? alternative.rawCp : -alternative.rawCp)));
  const winDrop = loss * 100;
  // Position-sharpness & already-decided evaluation damping for the chesscom
  // profile: avoids over-penalizing moves that stay completely winning/lost or
  // lose a small sliver in ultra-sharp forcing lines, while never excusing
  // material-hanging blunders or walking into forced mate.
  const materialLostForGuard = hasRealPosition ? netMaterialLostThroughBestReply(record, after) : null;
  const hungMaterial = materialLostForGuard !== null && materialLostForGuard >= CLASSIFICATION_THRESHOLDS.blunderMaterialLossCp;
  const walkedIntoMate = allowsMate(record, beforeCp, afterCp);
  const applySharpnessDamping = resolved.name === 'chesscom'
    && hasRealPosition
    && !walkedIntoMate
    && !hungMaterial
    && sharpness.effectiveDropMultiplier < 1;
  const gradedWinDrop = forcedSingleMove ? 0 : (applySharpnessDamping ? winDrop * sharpness.effectiveDropMultiplier : winDrop);
  const gradedExpectedPointLoss = forcedSingleMove ? 0 : (applySharpnessDamping ? expectedPointLoss * sharpness.effectiveDropMultiplier : expectedPointLoss);

  let base;
  if (resolved.book.requireTheory && hasRealPosition) {
    if (isBookMove(records, index, centipawnLoss, resolved.book)) {
      base = 'book';
    } else {
      const noBookProfile = { ...resolved, book: { maxPly: 0, maxCentipawnLoss: 0 } };
      base = profileLabel({ ply: index + 1, centipawnLoss, winDrop: gradedWinDrop, expectedPointLoss: gradedExpectedPointLoss, top }, noBookProfile);
    }
  } else {
    base = profileLabel({ ply: index + 1, centipawnLoss, winDrop: gradedWinDrop, expectedPointLoss: gradedExpectedPointLoss, top }, resolved);
  }
  if (base !== 'book' && !forcedSingleMove && resolved.errorGuards) {
    if (walkedIntoMate) {
      base = winBefore >= resolved.errorGuards.mateBlunderMinWinPercentBefore ? 'blunder' : 'mistake';
    } else if (base === 'blunder' && winBefore < resolved.errorGuards.blunderMinWinPercentBefore) {
      base = 'mistake';
    }
  }
  if (base !== 'book' && missEligible({ record, index, records, beforeCp, afterCp, winBefore, winAfter, winDrop, top, after, resolved, materialLost: materialLostForGuard })) {
    base = 'miss';
  } else if (base === 'best' && greatEligible({
    record, index, records, before, after, beforeCp, afterCp, winBefore, winAfter, top, resolved,
    greatConfig: ratingPolicy.great,
    slopeMultiplier,
    alternatives
  })) {
    base = 'great';
  } else if (base === 'good') {
    const deliveredMate = mateWhiteCp !== null;
    const isMate = isMateEvaluation(before, beforeCp) || isMateEvaluation(after, afterCp);
    const playedAlt = hasRealPosition
      ? alternatives.find((alt) => alt && alt.bestMoveUci === record.uci && Number.isFinite(alt.rawCp))
      : null;
    const tiedTopInMultiPv = Boolean(playedAlt) && ((record.color === 'w' ? playedAlt.rawCp : -playedAlt.rawCp) >= beforePlayerCp);
    const preservesExactMateDistance = hasRealPosition && isMate && centipawnLoss === 0
      && ((beforePlayerCp >= 9000 && afterPlayerCp >= beforePlayerCp)
        || (beforePlayerCp <= -9000 && afterPlayerCp >= beforePlayerCp));
    const promotesToBest = resolved.best && (
      (resolved.best.includeDeliveredMate === true && deliveredMate)
      || preservesExactMateDistance
      || (centipawnLoss === 0 && !isMate && tiedTopInMultiPv)
      || (centipawnLoss === 0 && !isMate
        && winBefore >= (resolved.best.zeroCplMinWinPercentBefore ?? 0)
        && winBefore <= (resolved.best.zeroCplMaxWinPercentBefore ?? 1))
    );
    if (promotesToBest) {
      base = 'best';
    } else if (resolved.excellent && resolved.excellent.enabled) {
      if ((beforePlayerCp >= 9000 && afterPlayerCp >= 9000)
        || (hasRealPosition && beforePlayerCp <= -9000 && afterPlayerCp <= -9000 && centipawnLoss <= 200)) {
        base = 'excellent';
      } else if (!isMate) {
        const expectedPointsLoss = Math.max(
          0,
          expectedPointsForPlayer(beforeCp, record.color, slopeMultiplier)
            - expectedPointsForPlayer(afterCp, record.color, slopeMultiplier)
        );
        if (expectedPointsLoss < resolved.excellent.expectedPointsLoss) base = 'excellent';
      }
    }
  }
  const brilliantConfig = ratingPolicy.brilliant || resolved.brilliant || BRILLIANT_CONFIG;
  const brilliantBaseEligible = base === 'best' || base === 'excellent' || base === 'good' || base === 'great'
    || (brilliantConfig.filterCounterCapture === true && base === 'inaccuracy');
  const brilliant = brilliantBaseEligible
    && brilliantEligible({
      record, index, records, before, after, beforeCp, afterCp, winBefore, winAfter, top, alternatives,
      baseSound: top || centipawnLoss <= BRILLIANT_CONFIG.maxCentipawnLoss || (beforePlayerCp >= 9000 && afterPlayerCp >= 9000),
      config: brilliantConfig,
      safeAlt: ratingPolicy.safeAlt,
      slopeMultiplier,
      playerElo: ratingPolicy.playerElo
    });
  return {
    type: brilliant ? 'brilliant' : base,
    baseType: base,
    profile: resolved.name,
    ...(ratingPolicy.active ? {
      ratingPolicy: {
        active: true,
        playerElo: ratingPolicy.playerElo,
        tier: ratingPolicy.tier,
        expectedPointsSlopeMultiplier: ratingPolicy.expectedPointsSlopeMultiplier
      }
    } : {}),
    loss,
    winDrop,
    gradedWinDrop,
    expectedPointLoss,
    centipawnLoss,
    ...(alternativeGaps.length ? { alternativeGapCp: Math.min(...alternativeGaps) } : {}),
    multiPv: {
      lineCount: multiPv.lineCount,
      consistentDepth: multiPv.consistentDepth,
      gapCp: multiPv.gapCp,
      thirdGapCp: multiPv.thirdGapCp,
      gapWin: multiPv.gapWin,
      gapExpectedPoints: multiPv.gapExpectedPoints,
      onlyGoodMove: multiPv.onlyGoodMove
    },
    sharpness: {
      score: sharpness.score,
      level: sharpness.level,
      decidedState: sharpness.decidedState,
      effectiveDropMultiplier: sharpness.effectiveDropMultiplier
    },
    decidedState: sharpness.decidedState,
    accuracy: lichessMoveAccuracy(winDrop),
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
  const multiPv = extractMultiPvMetrics(record, before, beforeCp);
  const sharpness = assessPositionSharpness(record, before, after, beforeCp, afterCp, multiPv);
  return {
    type,
    baseType,
    loss,
    winDrop: loss * 100,
    centipawnLoss,
    ...(alternativeGaps.length ? { alternativeGapCp: Math.min(...alternativeGaps) } : {}),
    multiPv: {
      lineCount: multiPv.lineCount,
      consistentDepth: multiPv.consistentDepth,
      gapCp: multiPv.gapCp,
      thirdGapCp: multiPv.thirdGapCp,
      gapWin: multiPv.gapWin,
      gapExpectedPoints: multiPv.gapExpectedPoints,
      onlyGoodMove: multiPv.onlyGoodMove
    },
    sharpness: {
      score: sharpness.score,
      level: sharpness.level,
      decidedState: sharpness.decidedState,
      effectiveDropMultiplier: sharpness.effectiveDropMultiplier
    },
    decidedState: sharpness.decidedState,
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

function classifyGameHybrid(records, options = {}) {
  return classifyGameHybridRaw(records, {
    CLASSIFICATION_PROFILES: PROFILES,
    classifyMoveWithProfile,
    expectedScore,
    wintrchessPointLoss,
    isBookMove,
    materialLostThroughBestReply,
    materialSacrificedThroughBestReply,
    resolveRatingAdjustedPolicy
  }, options);
}

module.exports = {
  BOOK_LINES,
  BRILLIANT_CONFIG,
  CLASSIFICATION_NAGS,
  CLASSIFICATION_STABILITY,
  CLASSIFICATION_THRESHOLDS,
  DEFAULT_LINE_WIDTH,
  DEFAULT_SYZYGY_ENDPOINT,
  MAX_SYZYGY_PIECES,
  ML_WEIGHTS_META,
  OPENING_BOOK,
  CLASSIFICATION_PROFILES: PROFILES,
  MAIA_ELO_BANDS,
  RATING_PARAMS,
  WINTRCHESS_CENTIPAWNS_GRADIENT,
  applySyzygyOverridesToRecords,
  assessPositionSharpness,
  baselineAccuracy,
  chesscomEstimateGameRating,
  chesscomGameAccuracy,
  clampElo,
  classifyGameHybrid,
  classifyMove,
  classifyMoveWithProfile,
  classifySacrificeShape,
  computeGameAccuracy,
  computeGameRating,
  countPiecesFromFen,
  cplMoveAccuracy,
  createSyzygyFenCache,
  defaultSyzygyCache,
  eloExpectedPoints,
  estimateGameRating,
  estimateMaiaMoves,
  evaluateSyzygyOverride,
  expectedScore,
  extractMultiPvMetrics,
  extractPieceGraphFeatures,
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
  parsePgnMainlineClocks,
  parsePlayerElo,
  performanceRatingFromResult,
  probeSyzygyPosition,
  ratingTierForElo,
  replayPgn,
  resolveRatingAdjustedPolicy,
  selectMaiaBotMove,
  shouldRecheckMove,
  strictWdlTier,
  stripPgnBraceComments,
  summarizeAccuracy,
  summarizeCplAccuracy,
  toAnnotatedPgn
};
