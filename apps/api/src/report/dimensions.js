// Dataset-backed report card: the six skill dimensions.
//
// Every number in this file is derived from rows the collector already stored.
// Nothing is estimated, imputed, or produced by an engine. Where a dimension
// cannot be supported by the available evidence it says so instead of guessing.
//
// Thresholds are OCC reporting conventions, not claims about rating. They are
// exported in the payload under `thresholds` so a reader can see exactly which
// band produced a label.
'use strict';

const { ENDGAME_PIECE_LIMIT } = require('./metrics');

const CONTRACT_VERSION = 'report-card/v1';
const MIN_GAMES = 5;
const MIN_MOVES = 40;
const MAX_EVIDENCE = 3;
const DEFAULT_RECENT_WINDOW = 10;
const MIN_WINDOW_GAMES = 3;

const sum = (games, field) => games.reduce((total, game) => total + (Number(game[field]) || 0), 0);
const mean = (total, count) => (count > 0 ? total / count : null);
const per100 = (part, whole) => (whole > 0 ? (part / whole) * 100 : null);
const share = (part, whole) => (whole > 0 ? part / whole : null);
const round = (value, digits = 1) => (value === null || value === undefined || !Number.isFinite(Number(value))
  ? null
  : Number(Number(value).toFixed(digits)));
const asPercent = (value, digits = 1) => (value === null ? null : `${round(value * 100, digits)}%`);

// Ascending bands: the first whose `upTo` the value does not exceed wins.
function band(value, steps) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return { severity: 0, label: 'no data' };
  }
  for (const step of steps) if (value <= step.upTo) return step;
  return steps[steps.length - 1];
}

function worst(...securities) {
  return securities.reduce((peak, entry) => Math.max(peak, entry.severity || 0), 0);
}

function verdictFor(severity) {
  if (severity >= 0.75) return 'weakness';
  if (severity >= 0.55) return 'watch';
  if (severity >= 0.3) return 'solid';
  return 'strength';
}

function confidenceFor(games, moves) {
  if (games >= 50 && moves >= 500) return 'high';
  if (games >= 15 && moves >= 150) return 'medium';
  return 'low';
}

// The practice handoff is deliberately not a button that pretends to work.
// Training pages build their queues from reviews saved in this browser; a
// dataset position is not in that library yet.
const PRACTICE = Object.freeze({
  available: false,
  reason: 'No training surface accepts a standalone position yet. Blunder Fix, Woodpecker and Blunder Shield build queues from reviews saved in this browser, and dataset positions are not saved reviews.',
  integrationNeeded: [
    'A position source that accepts { fen, playedMove, bestMove, label } instead of only saved-review records.',
    'A route that opens the drill page with a preloaded dataset position (the current router has no query-string handoff).',
    'An attempt recorder that can store results for positions with no saved review id.'
  ],
  availableAction: 'copy-fen'
});

function evidenceFor(rows, predicate, limit = MAX_EVIDENCE) {
  return rows
    .filter(predicate)
    .sort((left, right) => (Number(right.winPctLoss) || 0) - (Number(left.winPctLoss) || 0))
    .slice(0, limit)
    .map((row) => ({
      gameKey: row.gameKey,
      date: row.date,
      timeControl: row.timeControl?.raw || null,
      opponent: row.opponent || '',
      playerColor: row.playerColor || null,
      ply: row.ply,
      moveNumber: row.moveNumber,
      san: row.san,
      classification: row.classification,
      winPctLoss: round(row.winPctLoss),
      winPctBefore: round(row.winPctBefore),
      clock: row.clock === null ? null : round(row.clock, 0),
      fen: row.fenBefore,
      engineBestMove: row.bestMove || null
    }));
}

function periodOf(games) {
  const dates = games.map((game) => game.date).filter(Boolean).sort();
  return { from: dates[0] || null, to: dates[dates.length - 1] || null };
}

function baseDimension({ id, label, question, games }) {
  const moves = sum(games, 'moves');
  return {
    id,
    label,
    question,
    status: games.length >= MIN_GAMES && moves >= MIN_MOVES ? 'ok' : 'insufficient',
    severity: 0,
    verdict: 'insufficient',
    headline: null,
    explanation: [],
    metrics: [],
    sample: { games: games.length, moves },
    period: periodOf(games),
    confidence: confidenceFor(games.length, moves),
    caveats: [],
    evidence: [],
    practice: PRACTICE
  };
}

function insufficient(dimension, reason) {
  dimension.status = 'insufficient';
  dimension.verdict = 'insufficient';
  dimension.headline = 'Not enough stored evidence yet';
  dimension.explanation = [reason];
  dimension.severity = 0;
  return dimension;
}

// ---------------------------------------------------------------- opening play

function openingDimension({ games, evidence }) {
  const dimension = baseDimension({
    id: 'opening',
    label: 'Opening play',
    question: 'How well do the first ten moves go?',
    games
  });
  if (dimension.status !== 'ok') {
    return insufficient(dimension, `Only ${games.length} game(s) with ${dimension.sample.moves} opening moves are available; ${MIN_GAMES} games and ${MIN_MOVES} moves are needed before this is reported.`);
  }

  const openingAccuracy = mean(sum(games, 'openingAccuracySum'), sum(games, 'openingAccuracyCount'));
  const laterAccuracy = mean(sum(games, 'laterAccuracySum'), sum(games, 'laterAccuracyCount'));
  const openingErrors = sum(games, 'openingErrors');
  const openingMoves = sum(games, 'openingMoves');
  const errorRate = per100(openingErrors, openingMoves);
  const gap = openingAccuracy !== null && laterAccuracy !== null ? openingAccuracy - laterAccuracy : null;

  const errorBand = band(errorRate, [
    { upTo: 5, severity: 0.2, label: 'few' },
    { upTo: 9, severity: 0.5, label: 'moderate' },
    { upTo: 14, severity: 0.72, label: 'elevated' },
    { upTo: Infinity, severity: 0.9, label: 'high' }
  ]);
  const gapBand = gap === null
    ? { severity: 0, label: 'unknown' }
    : gap >= 1 ? { severity: 0.2, label: 'better than the rest of the game' }
      : gap >= -1 ? { severity: 0.45, label: 'level with the rest of the game' }
        : gap >= -3 ? { severity: 0.62, label: 'weaker than the rest of the game' }
          : { severity: 0.8, label: 'much weaker than the rest of the game' };
  dimension.severity = worst(errorBand, gapBand);
  dimension.verdict = verdictFor(dimension.severity);

  const ecoBuckets = new Map();
  for (const game of games) {
    if (!game.eco) continue;
    const bucket = ecoBuckets.get(game.eco) || { eco: game.eco, games: 0, score: 0, rated: 0 };
    bucket.games += 1;
    if (game.score !== null) { bucket.score += game.score; bucket.rated += 1; }
    ecoBuckets.set(game.eco, bucket);
  }
  const topEco = [...ecoBuckets.values()]
    .sort((left, right) => right.games - left.games || left.eco.localeCompare(right.eco))
    .slice(0, 5)
    .map((bucket) => ({
      eco: bucket.eco,
      games: bucket.games,
      scorePercent: bucket.rated ? round((bucket.score / bucket.rated) * 100) : null
    }));
  const named = games.filter((game) => game.opening).length;

  dimension.headline = `${round(openingAccuracy)}% opening accuracy across ${openingMoves} opening moves`;
  dimension.explanation = [
    `The opening phase is the first ten moves for each side (plies 1-20). Across ${games.length} games you played ${openingMoves} such moves and made ${openingErrors} blunders, mistakes or misses in them (${round(errorRate, 2)} per 100 moves).`,
    gap === null
      ? 'There is no comparable after-opening accuracy, so no opening-versus-rest comparison is made.'
      : `Your opening accuracy averages ${round(openingAccuracy)}% against ${round(laterAccuracy)}% after move ten: ${gap >= 0 ? 'an advantage of' : 'a gap of'} ${round(Math.abs(gap))} points. ${gap >= 1 ? 'The first ten moves are currently the cleanest part of your game.' : gap >= -1 ? 'The opening is about as accurate as the rest of the game.' : 'Errors are concentrated earlier than usual, before the position settles.'}`,
    `Your most played ECO codes are ${topEco.map((entry) => `${entry.eco} (${entry.games} game${entry.games === 1 ? '' : 's'}${entry.scorePercent === null ? '' : `, ${entry.scorePercent}% score`})`).join(', ')}.`
  ];
  dimension.metrics = [
    { label: 'Opening accuracy', value: round(openingAccuracy), unit: '%', sample: `${openingMoves} moves` },
    { label: 'After move 10', value: round(laterAccuracy), unit: '%', sample: `${sum(games, 'laterAccuracyCount')} moves` },
    { label: 'Opening errors', value: round(errorRate, 2), unit: 'per 100 moves', sample: `${openingErrors} errors` },
    { label: 'Games with an ECO code', value: sum(games.filter((game) => game.eco), 'moves') ? games.filter((game) => game.eco).length : 0, unit: 'games', sample: `of ${games.length}` }
  ];
  dimension.caveats = [
    'The opening phase is a fixed window (plies 1-20), not a detected end of book.',
    `Opening names come from the local OCC book and matched ${named} of ${games.length} games; ECO codes are the dataset's own labels and are shown instead of guessing a name.`,
    'Errors are the stored classifications for those plies; no move is re-evaluated.'
  ];
  dimension.evidence = evidenceFor(evidence, (row) => row.ply <= 20);
  dimension.key = { label: 'Opening accuracy', value: round(openingAccuracy), unit: '%', higherIsBetter: true };
  return dimension;
}

// ---------------------------------------------------------- tactical awareness

function tacticsDimension({ games, evidence }) {
  const dimension = baseDimension({
    id: 'tactics',
    label: 'Tactical awareness',
    question: 'How often does a move lose the position outright?',
    games
  });
  if (dimension.status !== 'ok') {
    return insufficient(dimension, `Only ${games.length} game(s) are available; ${MIN_GAMES} games and ${MIN_MOVES} moves are needed before tactical error rates are reported.`);
  }

  const moves = sum(games, 'moves');
  const blunders = sum(games, 'blunders');
  const mistakes = sum(games, 'mistakes');
  const misses = sum(games, 'misses');
  const inaccuracies = sum(games, 'inaccuracies');
  const bigSwings = sum(games, 'bigSwings');
  const withBlunder = games.filter((game) => game.blunders > 0).length;
  const blunderRate = per100(blunders, moves);
  const errorRate = per100(blunders + mistakes + misses, moves);
  const swingRate = per100(bigSwings, moves);
  const gameShare = share(withBlunder, games.length);

  const blunderBand = band(blunderRate, [
    { upTo: 3, severity: 0.2, label: 'rare' },
    { upTo: 6, severity: 0.45, label: 'occasional' },
    { upTo: 10, severity: 0.7, label: 'frequent' },
    { upTo: Infinity, severity: 0.9, label: 'very frequent' }
  ]);
  const swingBand = band(swingRate, [
    { upTo: 3, severity: 0.2, label: 'few' },
    { upTo: 6, severity: 0.45, label: 'moderate' },
    { upTo: 9, severity: 0.7, label: 'many' },
    { upTo: Infinity, severity: 0.9, label: 'very many' }
  ]);
  dimension.severity = worst(blunderBand, swingBand);
  dimension.verdict = verdictFor(dimension.severity);

  dimension.headline = `${round(blunderRate, 2)} blunders per 100 moves; ${round(gameShare * 100)}% of games contained one`;
  dimension.explanation = [
    `Across ${moves} of your moves, ${blunders} were classified as blunders and ${mistakes} as mistakes; ${misses} were missed opportunities and ${inaccuracies} were smaller losses.`,
    `${withBlunder} of ${games.length} games contained at least one blunder, and ${bigSwings} moves gave up 20 win-percentage points or more in a single move (${round(swingRate, 2)} per 100 moves).`,
    'This dimension counts stored classifications. It does not check whether the tactical motif was a fork, pin or skewer, because no motif layer exists yet.'
  ];
  dimension.metrics = [
    { label: 'Blunders', value: round(blunderRate, 2), unit: 'per 100 moves', sample: `${blunders} moves` },
    { label: 'Blunders + mistakes + misses', value: round(errorRate, 2), unit: 'per 100 moves', sample: `${blunders + mistakes + misses} moves` },
    { label: 'Moves losing 20+ win%', value: round(swingRate, 2), unit: 'per 100 moves', sample: `${bigSwings} moves` },
    { label: 'Games with a blunder', value: round(gameShare * 100), unit: '%', sample: `${withBlunder} of ${games.length}` }
  ];
  dimension.caveats = [
    'A blunder label is the collector\'s stored classification, not a fresh engine check.',
    'Rates are per move you made, so longer games contribute more to the sample.',
    'Win-percentage loss is the stored before/after pair for the same move.'
  ];
  dimension.evidence = evidenceFor(evidence, (row) => row.classification === 'blunder');
  dimension.key = { label: 'Blunders', value: round(blunderRate, 2), unit: 'per 100 moves', higherIsBetter: false };
  return dimension;
}

// ------------------------------------------------------------- piece activity

function activityDimension({ games, evidence }) {
  const dimension = baseDimension({
    id: 'activity',
    label: 'Piece activity',
    question: 'How much room did your pieces have?',
    games
  });
  if (dimension.status !== 'ok') {
    return insufficient(dimension, `Only ${dimension.sample.moves} moves are available; ${MIN_MOVES} are needed before mobility is reported.`);
  }

  const mobility = mean(sum(games, 'mobilitySum'), sum(games, 'mobilityCount'));
  const cramped = share(sum(games, 'crampedMoves'), sum(games, 'mobilityCount'));
  const captures = per100(sum(games, 'captures'), sum(games, 'moves'));
  const checks = per100(sum(games, 'checksGiven'), sum(games, 'moves'));

  const mobilityBand = band(mobility, [
    { upTo: 14, severity: 0.8, label: 'very cramped' },
    { upTo: 20, severity: 0.55, label: 'cramped' },
    { upTo: 26, severity: 0.35, label: 'average' },
    { upTo: Infinity, severity: 0.2, label: 'roomy' }
  ]);
  dimension.severity = worst(mobilityBand);
  dimension.verdict = verdictFor(dimension.severity);

  dimension.headline = `${round(mobility)} legal moves available on an average turn`;
  dimension.explanation = [
    `On an average turn you had ${round(mobility)} legal moves to choose from, measured over ${sum(games, 'mobilityCount')} stored positions. ${round(cramped * 100)}% of your turns offered twelve or fewer.`,
    `You captured on ${round(captures, 2)} moves per 100 and gave check on ${round(checks, 2)} per 100.`,
    'Mobility is the stored legal-move count for the position you moved in. It measures how much space the position gave you, not how well you used it.'
  ];
  dimension.metrics = [
    { label: 'Legal moves available', value: round(mobility), unit: 'per turn', sample: `${sum(games, 'mobilityCount')} positions` },
    { label: 'Cramped turns', value: round(cramped * 100), unit: '%', sample: '12 or fewer legal moves' },
    { label: 'Captures', value: round(captures, 2), unit: 'per 100 moves', sample: `${sum(games, 'captures')} captures` },
    { label: 'Checks given', value: round(checks, 2), unit: 'per 100 moves', sample: `${sum(games, 'checksGiven')} checks` }
  ];
  dimension.caveats = [
    'Legal-move count is a mobility proxy stored with each move; it is not a piece-placement or space evaluation.',
    'Captures and checks are move flags, not judgements about whether they were good.',
    'No piece-square or development data is stored, so this report cannot say whether pieces were on their best squares.'
  ];
  dimension.evidence = evidenceFor(evidence, (row) => row.classification !== null);
  dimension.key = { label: 'Legal moves available', value: round(mobility), unit: 'per turn', higherIsBetter: true };
  return dimension;
}


// --------------------------------------------------------------- king safety

function kingSafetyDimension({ games, evidence }) {
  const dimension = baseDimension({
    id: 'kingSafety',
    label: 'King safety',
    question: 'How often did the king get safe, and at what cost?',
    games
  });
  if (dimension.status !== 'ok') {
    return insufficient(dimension, `Only ${games.length} game(s) are available; ${MIN_GAMES} are needed before castling and check statistics are reported.`);
  }

  const castled = games.filter((game) => game.castledPly !== null).length;
  const castledShare = share(castled, games.length);
  const castleMove = mean(games.reduce((total, game) => total + (game.castledPly || 0), 0), castled * 2);
  const checksConceded = mean(sum(games, 'checksConceded'), games.length);
  const scoredCastled = games.filter((game) => game.castledPly !== null && game.score !== null);
  const scoredUncastled = games.filter((game) => game.castledPly === null && game.score !== null);
  const castledScore = mean(scoredCastled.reduce((total, game) => total + game.score, 0), scoredCastled.length);
  const uncastledScore = mean(scoredUncastled.reduce((total, game) => total + game.score, 0), scoredUncastled.length);

  const castlingSeverity = castledShare === null ? 0
    : castledShare >= 0.85 ? 0.2
      : castledShare >= 0.65 ? 0.45
        : castledShare >= 0.45 ? 0.7 : 0.9;
  const checkBand = band(checksConceded, [
    { upTo: 2.5, severity: 0.2, label: 'few' },
    { upTo: 4, severity: 0.45, label: 'moderate' },
    { upTo: 6, severity: 0.7, label: 'many' },
    { upTo: Infinity, severity: 0.9, label: 'very many' }
  ]);
  dimension.severity = Math.max(castlingSeverity, checkBand.severity);
  dimension.verdict = verdictFor(dimension.severity);

  dimension.headline = castledShare === null
    ? `Checks conceded: ${round(checksConceded, 2)} per game`
    : `Castled in ${round(castledShare * 100)}% of games, on average on move ${round(castleMove)}`;
  dimension.explanation = [
    `You castled in ${castled} of ${games.length} games${castleMove === null ? '' : `, on average on move ${round(castleMove)}`}. ${games.length - castled} games ended without you castling.`,
    `Opponents gave check ${round(checksConceded, 2)} times per game on average.`,
    castledScore !== null && uncastledScore !== null && scoredUncastled.length >= MIN_WINDOW_GAMES
      ? `Your score was ${round(castledScore * 100)}% in games where you castled and ${round(uncastledScore * 100)}% in the ${scoredUncastled.length} where you did not. This is a comparison of outcomes, not proof that castling caused them.`
      : 'There are not enough uncastled games to compare outcomes, so no castling-versus-score claim is made.'
  ];
  dimension.metrics = [
    { label: 'Castled', value: round(castledShare * 100), unit: '%', sample: `${castled} of ${games.length} games` },
    { label: 'Average castling move', value: round(castleMove), unit: 'move', sample: `${castled} games` },
    { label: 'Checks conceded', value: round(checksConceded, 2), unit: 'per game', sample: `${sum(games, 'checksConceded')} checks` },
    { label: 'Score when castled', value: round(castledScore * 100), unit: '%', sample: `${scoredCastled.length} games` }
  ];
  dimension.caveats = [
    'Castling is detected from the stored SAN of your own moves (O-O / O-O-O), not from a position evaluation.',
    'Checks conceded counts the opponent moves flagged as check.',
    'Outcome comparisons are descriptive; they are not a controlled comparison.'
  ];
  const uncastledKeys = new Set(games.filter((game) => game.castledPly === null).map((game) => game.gameKey));
  dimension.evidence = evidenceFor(evidence, (row) => uncastledKeys.has(row.gameKey));
  dimension.key = { label: 'Castled', value: round(castledShare * 100), unit: '%', higherIsBetter: true };
  return dimension;
}

// ------------------------------------------------- calculation and decisions

function calculationDimension({ games, evidence }) {
  const dimension = baseDimension({
    id: 'calculation',
    label: 'Calculation and decision quality',
    question: 'How much accuracy is lost per move, and under the clock?',
    games
  });
  if (dimension.status !== 'ok') {
    return insufficient(dimension, `Only ${games.length} game(s) with ${dimension.sample.moves} moves are available; ${MIN_GAMES} games and ${MIN_MOVES} moves are needed.`);
  }

  const accuracy = mean(sum(games, 'accuracySum'), sum(games, 'accuracyCount'));
  const acpl = mean(sum(games, 'cplSum'), sum(games, 'cplCount'));
  const swings = per100(sum(games, 'bigSwings'), sum(games, 'moves'));
  const pressureMoves = sum(games, 'pressureMoves');
  const pressureAccuracy = mean(sum(games, 'pressureAccuracySum'), sum(games, 'pressureAccuracyCount'));
  const relaxedAccuracy = mean(sum(games, 'relaxedAccuracySum'), sum(games, 'relaxedAccuracyCount'));
  const pressureDelta = pressureAccuracy !== null && pressureAccuracy !== null && relaxedAccuracy !== null
    ? pressureAccuracy - relaxedAccuracy
    : null;

  const accuracySeverity = accuracy === null ? 0
    : accuracy >= 90 ? 0.2
      : accuracy >= 85 ? 0.4
        : accuracy >= 78 ? 0.65 : 0.85;
  const swingBand = band(swings, [
    { upTo: 3, severity: 0.2, label: 'few' },
    { upTo: 6, severity: 0.45, label: 'moderate' },
    { upTo: 9, severity: 0.7, label: 'many' },
    { upTo: Infinity, severity: 0.9, label: 'very many' }
  ]);
  const pressureSeverity = pressureDelta === null || pressureMoves < MIN_MOVES
    ? 0
    : pressureDelta <= -2 ? 0.7 : pressureDelta <= -1 ? 0.5 : 0.2;
  dimension.severity = Math.max(accuracySeverity, swingBand.severity, pressureSeverity);
  dimension.verdict = verdictFor(dimension.severity);

  dimension.headline = `${round(accuracy)}% average accuracy; ${round(swings, 2)} moves per 100 lost 20+ win points`;
  dimension.explanation = [
    `Your stored accuracy averages ${round(accuracy)}% over ${sum(games, 'accuracyCount')} moves. The average centipawn loss is ${round(acpl)} per move.`,
    swings === null ? 'No win-percentage loss data is stored for these games.' : `${round(swings, 2)} moves per 100 changed the expected result by at least 20 percentage points, which is where a game usually turns.`,
    pressureDelta === null || pressureMoves < MIN_MOVES
      ? `Only ${pressureMoves} moves were made with 30 seconds or less on the clock, so no time-pressure comparison is made.`
      : `With 30 seconds or less you averaged ${round(pressureAccuracy)}% accuracy against ${round(relaxedAccuracy)}% with more than two minutes (${pressureMoves} low-clock moves). ${pressureDelta <= -1 ? 'Accuracy drops under the clock.' : 'There is no meaningful accuracy drop under the clock in this sample.'}`
  ];
  dimension.metrics = [
    { label: 'Average accuracy', value: round(accuracy), unit: '%', sample: `${sum(games, 'accuracyCount')} moves` },
    { label: 'Average centipawn loss', value: round(acpl), unit: 'cp per move', sample: `${sum(games, 'cplCount')} moves` },
    { label: 'Moves losing 20+ win%', value: round(swings, 2), unit: 'per 100 moves', sample: `${sum(games, 'bigSwings')} moves` },
    { label: 'Accuracy under 30s', value: round(pressureAccuracy), unit: '%', sample: `${pressureMoves} moves` }
  ];
  dimension.caveats = [
    'Accuracy and centipawn loss are the collector\'s stored values for your moves; they are not recomputed here.',
    'Average centipawn loss is an arithmetic mean over every stored move, so a few decisive positions can lift it well above a typical move. Read it next to the accuracy figure rather than on its own.',
    'The clock comparison splits on stored seconds remaining (30s or less versus more than 120s); moves between those values are in neither group.'
  ];
  const pressureRows = evidence.filter((row) => row.clock !== null && row.clock <= 30);
  dimension.evidence = pressureDelta !== null && pressureDelta <= -1 && pressureRows.length
    ? evidenceFor(pressureRows, () => true)
    : evidenceFor(evidence, () => true);
  dimension.key = { label: 'Average accuracy', value: round(accuracy), unit: '%', higherIsBetter: true };
  return dimension;
}

// -------------------------------------------------- endgame and conversion

function endgameDimension({ games, evidence }) {
  const dimension = baseDimension({
    id: 'endgame',
    label: 'Endgame and conversion',
    question: 'What happens once you are winning, and once the board empties?',
    games
  });

  const endgameGames = games.filter((game) => game.endgameReached);
  const conversionGames = games.filter((game) => game.peakWin >= 85);
  const converted = conversionGames.filter((game) => game.score === 1).length;
  const conversionRate = share(converted, conversionGames.length);
  const collapses = conversionGames.length - converted;
  const lateAccuracy = mean(sum(games, 'lateAccuracySum'), sum(games, 'lateAccuracyCount'));

  if (conversionGames.length < MIN_GAMES && endgameGames.length < MIN_GAMES) {
    return insufficient(dimension, `${conversionGames.length} game(s) reached a winning position and ${endgameGames.length} reached an endgame; ${MIN_GAMES} of either is needed.`);
  }

  const conversionSeverity = conversionRate === null ? 0
    : conversionRate >= 0.85 ? 0.2
      : conversionRate >= 0.72 ? 0.45
        : conversionRate >= 0.6 ? 0.72 : 0.9;
  dimension.severity = conversionSeverity;
  dimension.verdict = verdictFor(dimension.severity);

  dimension.headline = conversionRate === null
    ? `${endgameGames.length} games reached an endgame`
    : `${round(conversionRate * 100)}% of winning positions were converted (${collapses} slipped away)`;
  dimension.explanation = [
    conversionGames.length === 0
      ? 'No game in this window reached an 85% winning position, so conversion is not reported.'
      : `You reached an 85% or better winning position in ${conversionGames.length} games and won ${converted} of them. ${collapses} did not convert: those are draws or losses from a position the stored evaluation already had you winning.`,
    `In ${endgameGames.length} of ${games.length} games the final position had ${ENDGAME_PIECE_LIMIT} or fewer pieces besides the kings, which is how this report defines an endgame.`,
    lateAccuracy === null
      ? 'No late-move accuracy is stored for these games.'
      : `Accuracy over the last ten moves averages ${round(lateAccuracy)}%, against ${round(mean(sum(games, 'accuracySum'), sum(games, 'accuracyCount')))}% for the whole game.`
  ];
  dimension.metrics = [
    { label: 'Conversion rate', value: round(conversionRate * 100), unit: '%', sample: `${converted} of ${conversionGames.length} winning positions` },
    { label: 'Winning positions lost', value: collapses, unit: 'games', sample: '85%+ win expectancy, not won' },
    { label: 'Games reaching an endgame', value: endgameGames.length, unit: 'games', sample: `of ${games.length}` },
    { label: 'Last-ten-move accuracy', value: round(lateAccuracy), unit: '%', sample: `${sum(games, 'lateAccuracyCount')} moves` }
  ];
  dimension.caveats = [
    'A "winning position" is one where the stored win percentage for you reached 85% at some point; it is not a tablebase or engine re-check.',
    'Endgame detection reads only the piece-placement field of the final stored FEN and requires a game of at least 40 plies.',
    'The late-move window is the last 20 plies of each game, which includes games that never reached an endgame.'
  ];
  const collapseKeys = new Set(conversionGames.filter((game) => game.score !== 1).map((game) => game.gameKey));
  const collapseRows = evidenceFor(evidence, (row) => collapseKeys.has(row.gameKey));
  dimension.evidence = collapseRows.length ? collapseRows : evidenceFor(evidence, (row) => row.ply > 60);
  dimension.key = { label: 'Conversion rate', value: round(conversionRate * 100), unit: '%', higherIsBetter: true };
  return dimension;
}

// -------------------------------------------------------------- report build

const BUILDERS = [
  openingDimension,
  tacticsDimension,
  activityDimension,
  kingSafetyDimension,
  calculationDimension,
  endgameDimension
];

const THRESHOLDS = Object.freeze({
  blundersPer100Moves: { rare: 3, occasional: 6, frequent: 10 },
  movesLosing20WinPctPer100: { few: 3, moderate: 6, many: 9 },
  averageAccuracy: { strong: 90, solid: 85, needsWork: 78 },
  castledShare: { strong: 0.85, solid: 0.65, needsWork: 0.45 },
  checksConcededPerGame: { few: 2.5, moderate: 4, many: 6 },
  legalMovesAvailable: { roomy: 26, average: 20, cramped: 14 },
  openingErrorsPer100OpeningMoves: { few: 5, moderate: 9, elevated: 14 },
  conversionRate: { strong: 0.85, solid: 0.72, needsWork: 0.6 },
  note: 'Bands are OCC reporting conventions chosen for readability. They are not chess ratings, and a label is never a claim about playing strength.'
});

function byTimeControlRows(games) {
  const buckets = new Map();
  for (const game of games) {
    const category = game.timeControl?.category || 'unknown';
    const bucket = buckets.get(category) || { category, games: 0, moves: 0, cplSum: 0, cplCount: 0, blunders: 0, score: 0, rated: 0 };
    bucket.games += 1;
    bucket.moves += game.moves;
    bucket.cplSum += game.cplSum;
    bucket.cplCount += game.cplCount;
    bucket.blunders += game.blunders;
    if (game.score !== null) { bucket.score += game.score; bucket.rated += 1; }
    buckets.set(category, bucket);
  }
  return [...buckets.values()]
    .sort((left, right) => right.games - left.games)
    .map((bucket) => ({
      category: bucket.category,
      games: bucket.games,
      moves: bucket.moves,
      scorePercent: bucket.rated ? round((bucket.score / bucket.rated) * 100) : null,
      acpl: round(mean(bucket.cplSum, bucket.cplCount)),
      blundersPer100Moves: round(per100(bucket.blunders, bucket.moves), 2),
      reported: bucket.games >= MIN_GAMES
    }));
}

function recentVersusHistorical(games, windowSize) {
  const dated = games.filter((game) => Boolean(game.date)).sort((left, right) => right.date.localeCompare(left.date));
  const recent = dated.slice(0, windowSize);
  const historical = dated.slice(windowSize);
  const comparable = recent.length >= MIN_WINDOW_GAMES && historical.length >= MIN_WINDOW_GAMES;
  const rows = [];
  if (comparable) {
    for (const build of BUILDERS) {
      const recentDimension = build({ games: recent, evidence: [] });
      const historicalDimension = build({ games: historical, evidence: [] });
      if (recentDimension.status !== 'ok' || historicalDimension.status !== 'ok') continue;
      if (recentDimension.key?.value === null || historicalDimension.key?.value === null) continue;
      const delta = round(recentDimension.key.value - historicalDimension.key.value);
      rows.push({
        id: recentDimension.id,
        label: recentDimension.label,
        metric: recentDimension.key.label,
        unit: recentDimension.key.unit,
        recent: recentDimension.key.value,
        historical: historicalDimension.key.value,
        delta,
        higherIsBetter: recentDimension.key.higherIsBetter,
        improved: delta !== 0 && (recentDimension.key.higherIsBetter ? delta > 0 : delta < 0)
      });
    }
  }
  return {
    window: windowSize,
    recentGames: recent.length,
    historicalGames: historical.length,
    comparable,
    rows,
    note: comparable
      ? `The most recent ${recent.length} dated games are compared with the ${historical.length} older ones. This compares fixed windows; it is not a significance test.`
      : `A comparison needs at least ${MIN_WINDOW_GAMES} dated games on each side.`
  };
}

function buildReport({ games = [], evidence = [], coverage = {}, player, filters = {}, dataset = null, now = () => new Date() } = {}) {
  const context = { games, evidence };
  const dimensions = BUILDERS.map((build) => build(context));
  const ranked = dimensions
    .filter((dimension) => dimension.status === 'ok')
    .sort((left, right) => right.severity - left.severity);
  const weaknesses = ranked.filter((dimension) => dimension.verdict === 'weakness' || dimension.verdict === 'watch').slice(0, 2);
  const strengths = [...ranked].reverse()
    .filter((dimension) => dimension.verdict === 'strength' || dimension.verdict === 'solid')
    .slice(0, 2);

  const rated = games.filter((game) => game.score !== null);
  const summary = {
    games: games.length,
    moves: sum(games, 'moves'),
    scorePercent: rated.length ? round((rated.reduce((total, game) => total + game.score, 0) / rated.length) * 100) : null,
    headline: strengths.length && weaknesses.length
      ? `${strengths[0].label} is your steadiest area; ${weaknesses[0].label.toLowerCase()} is where the most evidence points to improvement.`
      : ranked.length
        ? `${ranked[0].label} carries the most concern in the stored evidence.`
        : 'Not enough stored evidence to describe strengths or weaknesses yet.',
    strengths: strengths.map((dimension) => ({ id: dimension.id, label: dimension.label, verdict: dimension.verdict, headline: dimension.headline })),
    weaknesses: weaknesses.map((dimension) => ({ id: dimension.id, label: dimension.label, verdict: dimension.verdict, headline: dimension.headline })),
    ranked: ranked.map((dimension) => ({ id: dimension.id, label: dimension.label, severity: round(dimension.severity, 2), verdict: dimension.verdict }))
  };

  const limitations = [
    'Every figure is derived from stored observations. No engine was started to produce this report, and no stored game, move or observation was changed.',
    'One observation per game supplies the moves, chosen deterministically; observations are never merged, averaged or reconciled into a consensus.',
    coverage.excludedGames ? `${coverage.excludedGames} game(s) were excluded because the chosen observation was incomplete or did not cover the stored ply count.` : null,
    `A dimension is reported only when it has at least ${MIN_GAMES} games and ${MIN_MOVES} moves behind it; below that it says so instead of showing a number.`,
    'No rating or single skill score is produced from these metrics; the six dimensions are reported separately and are not combined.',
    'Play style, opening preparation quality and opponent strength are not measured, because nothing in the stored data isolates them.',
    filters.timeControl && filters.timeControl !== 'all'
      ? `Only ${filters.timeControl} games are included, because a time-control filter is active.`
      : 'All time controls are mixed together unless a filter is applied; per-control figures are reported separately.'
  ].filter(Boolean);

  return {
    contractVersion: CONTRACT_VERSION,
    generatedAt: now().toISOString(),
    source: 'stored observations (read-only)',
    engineStarted: false,
    dataset,
    player: { name: player || null, games: games.length },
    filters,
    summary,
    dimensions,
    byTimeControl: byTimeControlRows(games),
    recentVsHistorical: recentVersusHistorical(games, filters.recentWindow || DEFAULT_RECENT_WINDOW),
    coverage,
    limitations,
    thresholds: THRESHOLDS
  };
}

module.exports = {
  BUILDERS,
  CONTRACT_VERSION,
  DEFAULT_RECENT_WINDOW,
  MAX_EVIDENCE,
  MIN_GAMES,
  MIN_MOVES,
  MIN_WINDOW_GAMES,
  PRACTICE,
  THRESHOLDS,
  activityDimension,
  band,
  buildReport,
  byTimeControlRows,
  calculationDimension,
  confidenceFor,
  endgameDimension,
  evidenceFor,
  kingSafetyDimension,
  mean,
  openingDimension,
  per100,
  periodOf,
  recentVersusHistorical,
  round,
  share,
  sum,
  tacticsDimension,
  verdictFor,
  worst
};
