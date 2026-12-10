// Dataset-backed report card: read-only measurement layer.
//
// Everything here reads the imported SQLite copy of the collected observations.
// Nothing starts Stockfish, nothing writes, and no PGN file is opened: the
// report is derived from rows that already exist (classification, cpl, accuracy,
// win% before/after, clock, legal-move count, SAN, FEN).
//
// Two rules keep the numbers honest:
//   * exactly one observation per game supplies the moves, chosen
//     deterministically (complete first, then fewest missing classifications,
//     then lowest observation number). Observations are never merged, averaged,
//     or reconciled into a consensus;
//   * a game whose chosen observation is incomplete or carries missing
//     classifications is excluded from the statistics and counted in coverage.
//
// FEN is used for one thing only: how much material was left in the final
// position. That decides whether a game reached an endgame. It is not an engine
// evaluation.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { normalizeDate, parseTimeControl } = require('@openchesscoach/contracts');
const { OPENING_BOOK } = require('@openchesscoach/core');

const DEFAULT_DB_PATH = path.resolve(__dirname, '..', '..', 'data', 'chessigma', 'collected.sqlite');
const MAX_OPENING_PLIES = 12;
const ENDGAME_PIECE_LIMIT = 12;
const ENDGAME_MIN_PLIES = 40;

// One observation per game. The ordering is a documented rule, not a guess:
// a complete capture beats a partial one, a capture with no missing
// classifications beats one with gaps, and ties are broken by observation
// number so the choice is stable across requests.
const CHOSEN_CTE = `
WITH picked AS (
  SELECT observation_id, game_key,
    ROW_NUMBER() OVER (
      PARTITION BY game_key
      ORDER BY complete DESC, missing_classifications ASC, observation_number ASC, observation_id ASC
    ) AS rn
  FROM observations
),
chosen AS (SELECT observation_id, game_key FROM picked WHERE rn = 1)
`;

const PLAYER_COLOR = `CASE WHEN LOWER(g.white) = ? THEN 'w' ELSE 'b' END`;
const PLAYER_FILTER = `(LOWER(g.white) = ? OR LOWER(g.black) = ?)`;

const GAMES_SQL = `
${CHOSEN_CTE}
SELECT
  g.game_key AS gameKey, g.date AS date, g.time_control AS timeControl, g.eco AS eco,
  g.result AS result, g.total_plies AS totalPlies, g.white AS white, g.black AS black,
  g.white_elo AS whiteElo, g.black_elo AS blackElo, g.complete AS gameComplete,
  o.method AS method, o.complete AS observationComplete,
  o.missing_classifications AS missingClassifications,
  m.color AS playerColor,
  COUNT(*) AS moves,
  SUM(m.cpl) AS cplSum, COUNT(m.cpl) AS cplCount,
  SUM(m.accuracy) AS accuracySum, COUNT(m.accuracy) AS accuracyCount,
  SUM(CASE WHEN m.classification = 'blunder' THEN 1 ELSE 0 END) AS blunders,
  SUM(CASE WHEN m.classification = 'mistake' THEN 1 ELSE 0 END) AS mistakes,
  SUM(CASE WHEN m.classification = 'miss' THEN 1 ELSE 0 END) AS misses,
  SUM(CASE WHEN m.classification = 'inaccuracy' THEN 1 ELSE 0 END) AS inaccuracies,
  SUM(CASE WHEN m.classification = 'brilliant' THEN 1 ELSE 0 END) AS brilliants,
  SUM(CASE WHEN m.classification = 'best' THEN 1 ELSE 0 END) AS bestMoves,
  SUM(CASE WHEN m.classification = 'theoretical' THEN 1 ELSE 0 END) AS theoreticalMoves,
  SUM(CASE WHEN m.win_pct_loss >= 20 THEN 1 ELSE 0 END) AS bigSwings,
  MIN(CASE WHEN m.san IN ('O-O', 'O-O-O') THEN m.ply END) AS castledPly,
  SUM(m.legal_move_count) AS mobilitySum, COUNT(m.legal_move_count) AS mobilityCount,
  SUM(CASE WHEN m.legal_move_count <= 12 THEN 1 ELSE 0 END) AS crampedMoves,
  SUM(CASE WHEN m.is_capture = 1 THEN 1 ELSE 0 END) AS captures,
  SUM(CASE WHEN m.is_check = 1 THEN 1 ELSE 0 END) AS checksGiven,
  MIN(m.clock) AS minClock,
  SUM(CASE WHEN m.clock <= 30 THEN 1 ELSE 0 END) AS pressureMoves,
  SUM(CASE WHEN m.clock <= 30 THEN m.accuracy END) AS pressureAccuracySum,
  COUNT(CASE WHEN m.clock <= 30 THEN m.accuracy END) AS pressureAccuracyCount,
  SUM(CASE WHEN m.clock <= 30 AND m.classification IN ('blunder', 'mistake', 'miss') THEN 1 ELSE 0 END) AS pressureErrors,
  SUM(CASE WHEN m.clock > 120 THEN m.accuracy END) AS relaxedAccuracySum,
  COUNT(CASE WHEN m.clock > 120 THEN m.accuracy END) AS relaxedAccuracyCount,
  SUM(CASE WHEN m.ply <= 20 THEN m.accuracy END) AS openingAccuracySum,
  COUNT(CASE WHEN m.ply <= 20 THEN m.accuracy END) AS openingAccuracyCount,
  SUM(CASE WHEN m.ply <= 20 THEN m.cpl END) AS openingCplSum,
  COUNT(CASE WHEN m.ply <= 20 THEN m.cpl END) AS openingCplCount,
  SUM(CASE WHEN m.ply <= 20 AND m.classification IN ('blunder', 'mistake', 'miss') THEN 1 ELSE 0 END) AS openingErrors,
  SUM(CASE WHEN m.ply <= 20 THEN 1 ELSE 0 END) AS openingMoves,
  SUM(CASE WHEN m.ply > 20 THEN m.accuracy END) AS laterAccuracySum,
  COUNT(CASE WHEN m.ply > 20 THEN m.accuracy END) AS laterAccuracyCount,
  SUM(CASE WHEN m.ply > g.total_plies - 20 THEN m.accuracy END) AS lateAccuracySum,
  COUNT(CASE WHEN m.ply > g.total_plies - 20 THEN m.accuracy END) AS lateAccuracyCount,
  SUM(CASE WHEN m.ply > g.total_plies - 20 AND m.classification IN ('blunder', 'mistake', 'miss') THEN 1 ELSE 0 END) AS lateErrors,
  MAX(CASE WHEN m.color = 'w' THEN m.win_pct_before ELSE 100 - m.win_pct_before END) AS peakWin
FROM chosen c
JOIN observations o ON o.observation_id = c.observation_id
JOIN games g ON g.game_key = c.game_key
JOIN moves m ON m.observation_id = c.observation_id
WHERE ${PLAYER_FILTER}
  AND m.color = ${PLAYER_COLOR}
GROUP BY g.game_key, m.color
`;

// Final position per game: material for the endgame flag, checks conceded, and
// the win% the game actually finished on.
const POSITIONS_SQL = `
${CHOSEN_CTE}
SELECT
  g.game_key AS gameKey, g.total_plies AS totalPlies,
  last.ply AS ply, last.san AS san, last.color AS lastColor,
  last.fen_before AS fenBefore, last.win_pct_before AS winBefore, last.win_pct_after AS winAfter,
  totals.checks AS checksTotal, totals.allMoves AS allMoves
FROM chosen c
JOIN games g ON g.game_key = c.game_key
JOIN (SELECT observation_id, MAX(ply) AS maxPly FROM moves GROUP BY observation_id) t
  ON t.observation_id = c.observation_id
JOIN moves last ON last.observation_id = c.observation_id AND last.ply = t.maxPly
LEFT JOIN (
  SELECT observation_id, SUM(CASE WHEN is_check = 1 THEN 1 ELSE 0 END) AS checks, COUNT(*) AS allMoves
  FROM moves GROUP BY observation_id
) totals ON totals.observation_id = c.observation_id
WHERE ${PLAYER_FILTER}
`;

// Opening SAN only, for naming the line through the local OCC book.
const OPENING_SQL = `
${CHOSEN_CTE}
SELECT g.game_key AS gameKey, m.ply AS ply, m.san AS san
FROM chosen c
JOIN games g ON g.game_key = c.game_key
JOIN moves m ON m.observation_id = c.observation_id
WHERE ${PLAYER_FILTER} AND m.ply <= ${MAX_OPENING_PLIES}
ORDER BY g.game_key, m.ply
`;

// Evidence candidates: the player's own errors, worst first. A second pass
// catches errors made under 30 seconds so the time-pressure insight can always
// show a position from that bucket.
const EVIDENCE_SQL = `
${CHOSEN_CTE}
SELECT
  g.game_key AS gameKey, g.date AS date, g.time_control AS timeControl, g.eco AS eco,
  g.white AS white, g.black AS black, g.result AS result, g.total_plies AS totalPlies,
  m.ply AS ply, m.san AS san, m.classification AS classification,
  m.win_pct_loss AS winPctLoss, m.win_pct_before AS winBefore, m.win_pct_after AS winAfter,
  m.cpl AS cpl, m.fen_before AS fenBefore, m.clock AS clock, m.best_move AS bestMove,
  m.color AS color
FROM chosen c
JOIN games g ON g.game_key = c.game_key
JOIN moves m ON m.observation_id = c.observation_id
WHERE ${PLAYER_FILTER}
  AND m.color = ${PLAYER_COLOR}
  AND m.classification IN ('blunder', 'mistake', 'miss')
  AND (:pressure_only = 0 OR (m.clock IS NOT NULL AND m.clock <= 30))
ORDER BY m.win_pct_loss DESC
LIMIT :limit
`;

function openReadOnlyDatabase(dbPath = DEFAULT_DB_PATH) {
  if (!fs.existsSync(dbPath)) {
    const error = new Error('The collected Chessigma dataset has not been imported yet.');
    error.code = 'DATASET_MISSING';
    error.hint = 'Run `npm run dataset:snapshot` then `npm run dataset:import --workspace @openchesscoach/api`.';
    throw error;
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

function listPlayers(db, limit = 25) {
  return db.prepare(`
    SELECT name, COUNT(*) AS games, MIN(date) AS firstDate, MAX(date) AS lastDate
    FROM (
      SELECT TRIM(white) AS name, date FROM games WHERE white IS NOT NULL AND TRIM(white) <> ''
      UNION ALL
      SELECT TRIM(black) AS name, date FROM games WHERE black IS NOT NULL AND TRIM(black) <> ''
    )
    GROUP BY name
    ORDER BY games DESC, name ASC
    LIMIT ?`).all(Math.max(1, Math.min(100, Number(limit) || 25)));
}

function readDatasetMeta(db) {
  const latest = db.prepare('SELECT * FROM imports ORDER BY id DESC LIMIT 1').get();
  if (!latest) return null;
  const totals = db.prepare(`SELECT
    (SELECT COUNT(*) FROM games) AS games,
    (SELECT COUNT(*) FROM observations) AS observations,
    (SELECT COUNT(*) FROM moves) AS moves`).get();
  return {
    datasetId: latest.dataset_id,
    version: latest.snapshot_version,
    importedAt: latest.imported_at,
    counts: { games: totals.games, observations: totals.observations, moves: totals.moves }
  };
}

// Count the pieces that are not kings. Only the piece-placement field of the
// FEN is read.
function nonKingPieceCount(fen) {
  const placement = String(fen || '').split(' ')[0];
  let count = 0;
  for (const char of placement) {
    if (char === 'p' || char === 'n' || char === 'b' || char === 'r' || char === 'q') count += 1;
    else if (char === 'P' || char === 'N' || char === 'B' || char === 'R' || char === 'Q') count += 1;
  }
  return count;
}

// Longest matching line from the local OCC book. A game whose first plies match
// nothing stays unnamed rather than being guessed into a family.
function matchOpening(sans) {
  let best = null;
  for (const [name, line, variation] of OPENING_BOOK) {
    const lineMoves = line.split(/\s+/).filter(Boolean);
    if (!lineMoves.length || lineMoves.length > sans.length) continue;
    const matches = lineMoves.every((move, index) => move === sans[index]);
    if (!matches) continue;
    if (!best || lineMoves.length > best.ply) best = { name, variation, ply: lineMoves.length };
  }
  return best;
}

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function scoreFor(result, color) {
  const whiteScore = result === '1-0' ? 1 : result === '0-1' ? 0 : result === '1/2-1/2' ? 0.5 : null;
  if (whiteScore === null) return null;
  return color === 'w' ? whiteScore : 1 - whiteScore;
}

/**
 * Load every stored row the report needs for one player.
 *
 * @returns {{games: object[], evidence: object[], coverage: object}}
 */
function loadPlayerDataset(db, player, { evidenceLimit = 150, pressureLimit = 40 } = {}) {
  const name = String(player || '').trim();
  if (!name) throw new TypeError('player is required');
  const key = name.toLowerCase();

  const positionRows = db.prepare(POSITIONS_SQL).all(key, key);
  const positions = new Map(positionRows.map((row) => [row.gameKey, row]));

  const sansByGame = new Map();
  for (const row of db.prepare(OPENING_SQL).all(key, key)) {
    const list = sansByGame.get(row.gameKey) || [];
    list.push(String(row.san || ''));
    sansByGame.set(row.gameKey, list);
  }

  const games = [];
  let excluded = 0;
  for (const row of db.prepare(GAMES_SQL).all(key, key, key)) {
    const position = positions.get(row.gameKey) || null;
    const sans = sansByGame.get(row.gameKey) || [];
    const opening = matchOpening(sans);
    const timeControl = parseTimeControl(row.timeControl);
    const color = row.playerColor === 'b' ? 'b' : 'w';
    const endgamePieces = position ? nonKingPieceCount(position.fenBefore) : null;
    const endgameReached = endgamePieces !== null
      && endgamePieces <= ENDGAME_PIECE_LIMIT
      && num(row.totalPlies) >= ENDGAME_MIN_PLIES;
    const moves = num(row.moves);
    // A game is reportable when the chosen observation covers it completely and
    // its move rows agree with the stored ply count.
    const reportable = moves > 0
      && num(row.gameComplete) === 1
      && num(row.observationComplete) === 1
      && num(row.missingClassifications) === 0
      && num(row.totalPlies) > 0
      && Math.min(num(position?.allMoves), num(row.totalPlies)) > 0
      && num(position?.allMoves) >= num(row.totalPlies) - 1;
    if (!reportable) { excluded += 1; continue; }

    games.push({
      gameKey: row.gameKey,
      date: normalizeDate(row.date),
      rawDate: row.date || null,
      timeControl,
      eco: row.eco || null,
      result: row.result || '*',
      score: scoreFor(row.result, color),
      totalPlies: num(row.totalPlies),
      white: row.white || '',
      black: row.black || '',
      playerColor: color,
      opponent: color === 'w' ? row.black || '' : row.white || '',
      playerElo: color === 'w' ? row.whiteElo : row.blackElo,
      opponentElo: color === 'w' ? row.blackElo : row.whiteElo,
      opening,
      openingSans: sans,
      moves,
      cplSum: num(row.cplSum), cplCount: num(row.cplCount),
      accuracySum: num(row.accuracySum), accuracyCount: num(row.accuracyCount),
      blunders: num(row.blunders), mistakes: num(row.mistakes), misses: num(row.misses),
      inaccuracies: num(row.inaccuracies), brilliants: num(row.brilliants),
      bestMoves: num(row.bestMoves), theoreticalMoves: num(row.theoreticalMoves),
      bigSwings: num(row.bigSwings),
      castledPly: row.castledPly === null || row.castledPly === undefined ? null : num(row.castledPly),
      mobilitySum: num(row.mobilitySum), mobilityCount: num(row.mobilityCount),
      crampedMoves: num(row.crampedMoves),
      captures: num(row.captures), checksGiven: num(row.checksGiven),
      checksConceded: Math.max(0, num(position?.checksTotal) - num(row.checksGiven)),
      minClock: row.minClock === null || row.minClock === undefined ? null : num(row.minClock),
      pressureMoves: num(row.pressureMoves),
      pressureAccuracySum: num(row.pressureAccuracySum), pressureAccuracyCount: num(row.pressureAccuracyCount),
      pressureErrors: num(row.pressureErrors),
      relaxedAccuracySum: num(row.relaxedAccuracySum), relaxedAccuracyCount: num(row.relaxedAccuracyCount),
      openingAccuracySum: num(row.openingAccuracySum), openingAccuracyCount: num(row.openingAccuracyCount),
      openingCplSum: num(row.openingCplSum), openingCplCount: num(row.openingCplCount),
      openingErrors: num(row.openingErrors), openingMoves: num(row.openingMoves),
      laterAccuracySum: num(row.laterAccuracySum), laterAccuracyCount: num(row.laterAccuracyCount),
      lateAccuracySum: num(row.lateAccuracySum), lateAccuracyCount: num(row.lateAccuracyCount),
      lateErrors: num(row.lateErrors),
      peakWin: num(row.peakWin),
      endgameReached,
      endgamePieces,
      finalWin: endgamePieces === null ? null : (position.winAfter === null || position.winAfter === undefined
        ? null
        : (color === 'w' ? num(position.winAfter) : 100 - num(position.winAfter)))
    });
  }

  const mapEvidence = (row) => ({
    gameKey: row.gameKey,
    date: normalizeDate(row.date),
    timeControl: parseTimeControl(row.timeControl),
    eco: row.eco || null,
    white: row.white || '',
    black: row.black || '',
    // The mover is the attributed player, so this is the player's colour.
    playerColor: row.color === 'b' ? 'b' : 'w',
    opponent: (row.color === 'b' ? row.white : row.black) || '',
    result: row.result || '*',
    ply: num(row.ply),
    moveNumber: Math.ceil(num(row.ply) / 2),
    san: row.san || '',
    classification: row.classification || null,
    cpl: row.cpl === null || row.cpl === undefined ? null : num(row.cpl),
    clock: row.clock === null || row.clock === undefined ? null : num(row.clock),
    fenBefore: row.fenBefore || null,
    // Stored win% is White-oriented; every explanation speaks from the player's
    // side, so the value is mirrored for Black.
    winPctBefore: row.winBefore === null || row.winBefore === undefined ? null
      : (row.color === 'w' ? num(row.winBefore) : 100 - num(row.winBefore)),
    winPctLoss: row.winPctLoss === null || row.winPctLoss === undefined ? null : num(row.winPctLoss),
    bestMove: row.bestMove || null
  });

  const worst = db.prepare(EVIDENCE_SQL).all({ pressure_only: 0, limit: Math.max(1, Math.min(400, evidenceLimit)) }, key, key, key).map(mapEvidence);
  const pressure = db.prepare(EVIDENCE_SQL).all({ pressure_only: 1, limit: Math.max(1, Math.min(100, pressureLimit)) }, key, key, key).map(mapEvidence);
  const byGame = new Map();
  for (const row of [...worst, ...pressure]) {
    if (!byGame.has(row.gameKey) || num(byGame.get(row.gameKey).winPctLoss) < num(row.winPctLoss)) byGame.set(row.gameKey, row);
  }

  const dated = games.filter((game) => Boolean(game.date)).sort((left, right) => right.date.localeCompare(left.date));
  return {
    games,
    evidence: [...byGame.values()],
    coverage: {
      games: games.length,
      excludedGames: excluded,
      datedGames: dated.length,
      undatedGames: games.length - dated.length,
      observationsUsed: games.length,
      firstDate: dated.length ? dated[dated.length - 1].date : null,
      lastDate: dated.length ? dated[0].date : null,
      rule: 'One observation per game (complete, then fewest missing classifications, then lowest observation number). Observations are never merged or averaged.'
    }
  };
}

module.exports = {
  DEFAULT_DB_PATH,
  ENDGAME_MIN_PLIES,
  ENDGAME_PIECE_LIMIT,
  MAX_OPENING_PLIES,
  listPlayers,
  loadPlayerDataset,
  matchOpening,
  nonKingPieceCount,
  openReadOnlyDatabase,
  readDatasetMeta,
  scoreFor
};
