// SQLite persistence for the collected-review dataset.
//
// Node's built-in `node:sqlite` is used deliberately: no new dependency, no
// native build, no server process. The database is a local artifact derived
// from a snapshot; it can always be rebuilt from `games.ndjson`.
//
// Import rules:
//   * a game is upserted by (dataset_id, game_key);
//   * an observation is inserted once, keyed by observation_id, which already
//     contains the capture hash — re-importing the same capture is a no-op;
//   * a move row is attached only when its observation row was newly inserted,
//     so an existing observation is never rewritten;
//   * each snapshot import runs inside one transaction and records a receipt;
//   * re-importing the identical snapshot is detected by (version, file hash)
//     and skipped.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { forEachSnapshotGame, readSnapshotManifest } = require('./snapshot');
const { compareObservations } = require('./chessigma');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id TEXT NOT NULL,
  snapshot_version TEXT NOT NULL,
  snapshot_sha256 TEXT NOT NULL,
  source TEXT,
  imported_at TEXT NOT NULL,
  games_total INTEGER NOT NULL,
  games_complete INTEGER NOT NULL,
  games_partial INTEGER NOT NULL,
  observations_total INTEGER NOT NULL,
  UNIQUE (snapshot_version, snapshot_sha256)
);
CREATE TABLE IF NOT EXISTS games (
  dataset_id TEXT NOT NULL,
  game_key TEXT NOT NULL,
  game_id TEXT NOT NULL,
  pgn_sha256 TEXT,
  pgn_file TEXT,
  chessigma_game_id TEXT,
  white TEXT,
  black TEXT,
  result TEXT,
  date TEXT,
  event TEXT,
  eco TEXT,
  time_control TEXT,
  termination TEXT,
  white_elo INTEGER,
  black_elo INTEGER,
  total_plies INTEGER NOT NULL,
  complete INTEGER NOT NULL,
  observation_count INTEGER NOT NULL,
  complete_observation_count INTEGER NOT NULL,
  target_observations INTEGER NOT NULL,
  partial_reason TEXT,
  snapshot_version TEXT NOT NULL,
  PRIMARY KEY (dataset_id, game_key)
);
CREATE TABLE IF NOT EXISTS observations (
  observation_id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL,
  game_key TEXT NOT NULL,
  observation_number INTEGER,
  method TEXT NOT NULL,
  status TEXT,
  complete INTEGER NOT NULL,
  validated INTEGER NOT NULL,
  created_at TEXT,
  imported_at TEXT,
  captured_at TEXT,
  review_id TEXT,
  review_label TEXT,
  capture_sha256 TEXT,
  checks_passed INTEGER,
  checks_total INTEGER,
  coverage_json TEXT,
  limitations_json TEXT,
  review_summaries_json TEXT,
  game_analysis_json TEXT,
  pgn_sha256 TEXT,
  missing_classifications INTEGER,
  snapshot_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS observations_by_game ON observations (dataset_id, game_key, observation_number);
CREATE TABLE IF NOT EXISTS moves (
  observation_id TEXT NOT NULL,
  ply INTEGER NOT NULL,
  color TEXT,
  san TEXT,
  uci TEXT,
  fen_before TEXT,
  classification TEXT,
  accuracy REAL,
  eval_before REAL,
  eval_after REAL,
  cpl REAL,
  best_move TEXT,
  mate_before INTEGER,
  mate_after INTEGER,
  win_pct_before REAL,
  win_pct_after REAL,
  win_pct_loss REAL,
  top_moves_json TEXT,
  clock REAL,
  move_time REAL,
  is_capture INTEGER,
  is_check INTEGER,
  legal_move_count INTEGER,
  PRIMARY KEY (observation_id, ply)
);
`;

function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA_SQL);
  return db;
}

function bool(value) {
  return value ? 1 : 0;
}

function nullable(value) {
  return value === undefined ? null : value;
}

function jsonOrNull(value) {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

const GAME_UPSERT = `
INSERT INTO games (
  dataset_id, game_key, game_id, pgn_sha256, pgn_file, chessigma_game_id,
  white, black, result, date, event, eco, time_control, termination,
  white_elo, black_elo, total_plies, complete, observation_count,
  complete_observation_count, target_observations, partial_reason, snapshot_version
) VALUES (
  ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
)
ON CONFLICT (dataset_id, game_key) DO UPDATE SET
  game_id = excluded.game_id,
  pgn_sha256 = excluded.pgn_sha256,
  pgn_file = excluded.pgn_file,
  chessigma_game_id = excluded.chessigma_game_id,
  white = excluded.white,
  black = excluded.black,
  result = excluded.result,
  date = excluded.date,
  event = excluded.event,
  eco = excluded.eco,
  time_control = excluded.time_control,
  termination = excluded.termination,
  white_elo = excluded.white_elo,
  black_elo = excluded.black_elo,
  -- The collection is append-only, so a snapshot can only add observations to
  -- a game. A snapshot that saw fewer files (the game was being written when it
  -- was read) must never downgrade what an earlier snapshot already proved.
  total_plies = MAX(games.total_plies, excluded.total_plies),
  complete = MAX(games.complete, excluded.complete),
  observation_count = MAX(games.observation_count, excluded.observation_count),
  complete_observation_count = MAX(games.complete_observation_count, excluded.complete_observation_count),
  target_observations = excluded.target_observations,
  partial_reason = CASE WHEN excluded.complete = 1 OR games.complete = 1 THEN NULL ELSE excluded.partial_reason END,
  snapshot_version = excluded.snapshot_version`;

const OBSERVATION_INSERT = `
INSERT INTO observations (
  observation_id, dataset_id, game_key, observation_number, method, status,
  complete, validated, created_at, imported_at, captured_at, review_id,
  review_label, capture_sha256, checks_passed, checks_total, coverage_json,
  limitations_json, review_summaries_json, game_analysis_json, pgn_sha256,
  missing_classifications, snapshot_version
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (observation_id) DO NOTHING`;

const MOVE_INSERT = `
INSERT OR REPLACE INTO moves (
  observation_id, ply, color, san, uci, fen_before, classification, accuracy,
  eval_before, eval_after, cpl, best_move, mate_before, mate_after,
  win_pct_before, win_pct_after, win_pct_loss, top_moves_json, clock,
  move_time, is_capture, is_check, legal_move_count
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * Import one snapshot directory. Safe to call repeatedly.
 * @returns {Promise<{skipped: boolean, version: string, games: number, observations: number, moves: number, duplicates: number}>}
 */
async function importSnapshot(db, snapshotDir, { now = () => new Date().toISOString() } = {}) {
  const manifest = readSnapshotManifest(snapshotDir);
  const version = manifest.version;
  const snapshotSha = manifest.files?.gamesNdjson?.sha256;
  if (!version || !snapshotSha) throw new Error('snapshot manifest is missing version or games.ndjson hash');

  const existing = db.prepare('SELECT id FROM imports WHERE snapshot_version = ? AND snapshot_sha256 = ?').get(version, snapshotSha);
  if (existing) {
    return { skipped: true, version, games: 0, observations: 0, moves: 0, duplicates: 0 };
  }

  const insertImport = db.prepare(`
    INSERT INTO imports (dataset_id, snapshot_version, snapshot_sha256, source, imported_at,
      games_total, games_complete, games_partial, observations_total)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const upsertGame = db.prepare(GAME_UPSERT);
  const insertObservation = db.prepare(OBSERVATION_INSERT);
  const insertMove = db.prepare(MOVE_INSERT);

  let games = 0;
  let observations = 0;
  let moves = 0;
  let duplicates = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    await forEachSnapshotGame(snapshotDir, (game) => {
      upsertGame.run(
        game.datasetId, game.gameKey, game.gameId, nullable(game.pgnSha256), nullable(game.pgnFile),
        nullable(game.chessigmaGameId), nullable(game.white), nullable(game.black), nullable(game.result),
        nullable(game.date), nullable(game.event), nullable(game.eco), nullable(game.timeControl),
        nullable(game.termination), nullable(game.whiteElo), nullable(game.blackElo),
        Number(game.totalPlies) || 0, bool(game.complete), Number(game.observationCount) || 0,
        Number(game.completeObservationCount) || 0, Number(game.targetObservations) || 3,
        nullable(game.partialReason), version
      );
      games += 1;
      for (const observation of game.observations || []) {
        const result = insertObservation.run(
          observation.observationId, game.datasetId, game.gameKey,
          nullable(observation.observationNumber), observation.method, nullable(observation.status),
          bool(observation.complete), bool(observation.validated), nullable(observation.createdAt),
          nullable(observation.importedAt), nullable(observation.capturedAt), nullable(observation.reviewId),
          nullable(observation.reviewLabel), nullable(observation.captureSha256),
          nullable(observation.checksPassed), nullable(observation.checksTotal),
          jsonOrNull(observation.coverage), jsonOrNull(observation.limitations),
          jsonOrNull(observation.reviewSummaries), jsonOrNull(observation.gameAnalysis),
          nullable(observation.pgnSha256), Number(observation.missingClassifications) || 0, version
        );
        if (!result.changes) {
          duplicates += 1;
          continue;
        }
        observations += 1;
        for (const move of observation.moves || []) {
          insertMove.run(
            observation.observationId, move.ply, nullable(move.color), nullable(move.san),
            nullable(move.uci), nullable(move.fenBefore), nullable(move.classification),
            nullable(move.accuracy), nullable(move.evalBefore), nullable(move.evalAfter),
            nullable(move.cpl), nullable(move.bestMove), nullable(move.mateBefore),
            nullable(move.mateAfter), nullable(move.winPctBefore), nullable(move.winPctAfter),
            nullable(move.winPctLoss), jsonOrNull(move.topMoves), nullable(move.clock),
            nullable(move.moveTime), typeof move.isCapture === 'boolean' ? bool(move.isCapture) : null,
            typeof move.isCheck === 'boolean' ? bool(move.isCheck) : null, nullable(move.legalMoveCount)
          );
          moves += 1;
        }
      }
    });
    insertImport.run(
      manifest.datasetId, version, snapshotSha,
      manifest.source?.observationsRoot ? String(manifest.source.observationsRoot) : null,
      now(), manifest.counts?.games || games, manifest.counts?.completeGames || 0,
      manifest.counts?.partialGames || 0, manifest.counts?.observations || observations
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return { skipped: false, version, games, observations, moves, duplicates };
}

function readJsonColumn(value) {
  if (value === null || value === undefined) return null;
  try { return JSON.parse(value); } catch (_error) { return null; }
}

function mapGameRow(row) {
  if (!row) return null;
  return {
    datasetId: row.dataset_id,
    gameKey: row.game_key,
    gameId: row.game_id,
    pgnSha256: row.pgn_sha256,
    pgnFile: row.pgn_file,
    chessigmaGameId: row.chessigma_game_id,
    white: row.white,
    black: row.black,
    result: row.result,
    date: row.date,
    event: row.event,
    eco: row.eco,
    timeControl: row.time_control,
    termination: row.termination,
    whiteElo: row.white_elo,
    blackElo: row.black_elo,
    totalPlies: row.total_plies,
    complete: Boolean(row.complete),
    observationCount: row.observation_count,
    completeObservationCount: row.complete_observation_count,
    targetObservations: row.target_observations,
    partialReason: row.partial_reason,
    snapshotVersion: row.snapshot_version
  };
}

function mapMoveRow(row) {
  return {
    ply: row.ply,
    color: row.color,
    san: row.san,
    uci: row.uci,
    fenBefore: row.fen_before,
    classification: row.classification,
    accuracy: row.accuracy,
    evalBefore: row.eval_before,
    evalAfter: row.eval_after,
    cpl: row.cpl,
    bestMove: row.best_move,
    mateBefore: row.mate_before,
    mateAfter: row.mate_after,
    winPctBefore: row.win_pct_before,
    winPctAfter: row.win_pct_after,
    winPctLoss: row.win_pct_loss,
    topMoves: readJsonColumn(row.top_moves_json),
    clock: row.clock,
    moveTime: row.move_time,
    isCapture: row.is_capture === null ? null : Boolean(row.is_capture),
    isCheck: row.is_check === null ? null : Boolean(row.is_check),
    legalMoveCount: row.legal_move_count
  };
}

function mapObservationRow(row) {
  return {
    observationId: row.observation_id,
    datasetId: row.dataset_id,
    gameKey: row.game_key,
    observationNumber: row.observation_number,
    method: row.method,
    status: row.status,
    complete: Boolean(row.complete),
    validated: Boolean(row.validated),
    createdAt: row.created_at,
    importedAt: row.imported_at,
    capturedAt: row.captured_at,
    reviewId: row.review_id,
    reviewLabel: row.review_label,
    captureSha256: row.capture_sha256,
    checksPassed: row.checks_passed,
    checksTotal: row.checks_total,
    coverage: readJsonColumn(row.coverage_json),
    limitations: readJsonColumn(row.limitations_json) || [],
    reviewSummaries: readJsonColumn(row.review_summaries_json),
    gameAnalysis: readJsonColumn(row.game_analysis_json),
    pgnSha256: row.pgn_sha256,
    missingClassifications: row.missing_classifications,
    snapshotVersion: row.snapshot_version
  };
}

function getDatasetInfo(db) {
  const latest = db.prepare('SELECT * FROM imports ORDER BY id DESC LIMIT 1').get();
  if (!latest) return null;
  const totals = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM games) AS games,
      (SELECT COUNT(*) FROM games WHERE complete = 1) AS complete_games,
      (SELECT COUNT(*) FROM games WHERE complete = 0) AS partial_games,
      (SELECT COUNT(*) FROM observations) AS observations,
      (SELECT COUNT(*) FROM moves) AS moves`).get();
  const methods = db.prepare('SELECT method, COUNT(*) AS count FROM observations GROUP BY method ORDER BY method').all();
  const classifications = db.prepare(`
    SELECT classification, COUNT(*) AS count FROM moves
    WHERE classification IS NOT NULL GROUP BY classification ORDER BY count DESC`).all();
  return {
    datasetId: latest.dataset_id,
    version: latest.snapshot_version,
    snapshotSha256: latest.snapshot_sha256,
    source: latest.source,
    importedAt: latest.imported_at,
    counts: {
      games: totals.games,
      completeGames: totals.complete_games,
      partialGames: totals.partial_games,
      observations: totals.observations,
      moves: totals.moves
    },
    observationMethods: methods.map((row) => ({ method: row.method, count: row.count })),
    classifications: Object.fromEntries(classifications.map((row) => [row.classification, row.count])),
    imports: db.prepare('SELECT snapshot_version, snapshot_sha256, imported_at, games_total, observations_total FROM imports ORDER BY id DESC LIMIT 10').all()
  };
}

function listGames(db, { status = 'all', query = '', limit = 50, offset = 0 } = {}) {
  const clauses = [];
  const params = [];
  if (status === 'complete') clauses.push('complete = 1');
  else if (status === 'partial') clauses.push('complete = 0');
  if (query) {
    clauses.push('(LOWER(white) LIKE ? OR LOWER(black) LIKE ? OR LOWER(game_key) LIKE ? OR game_key = ?)');
    const pattern = `%${String(query).toLowerCase()}%`;
    params.push(pattern, pattern, pattern, String(query));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS count FROM games ${where}`).get(...params).count;
  const rows = db.prepare(`
    SELECT * FROM games ${where}
    ORDER BY date DESC, game_key ASC
    LIMIT ? OFFSET ?`).all(...params, limit, offset);
  return { total, limit, offset, games: rows.map(mapGameRow) };
}

function getGame(db, datasetId, gameKey) {
  const gameRow = db.prepare('SELECT * FROM games WHERE dataset_id = ? AND game_key = ?').get(datasetId, gameKey);
  if (!gameRow) return null;
  const observationRows = db.prepare(`
    SELECT * FROM observations WHERE dataset_id = ? AND game_key = ?
    ORDER BY observation_number ASC, observation_id ASC`).all(datasetId, gameKey);
  const observations = observationRows.map(mapObservationRow);
  if (observations.length) {
    const placeholders = observations.map(() => '?').join(', ');
    const moveRows = db.prepare(`
      SELECT * FROM moves WHERE observation_id IN (${placeholders}) ORDER BY observation_id, ply`).all(...observations.map((observation) => observation.observationId));
    const byObservation = new Map(observations.map((observation) => [observation.observationId, []]));
    for (const row of moveRows) byObservation.get(row.observation_id)?.push(mapMoveRow(row));
    for (const observation of observations) observation.moves = byObservation.get(observation.observationId) || [];
  }
  const game = mapGameRow(gameRow);
  const comparison = compareObservations(observations, game.totalPlies);
  const statistics = observations.map((observation) => {
    const summary = { observationId: observation.observationId, observationNumber: observation.observationNumber, method: observation.method, sides: {} };
    for (const [code, color] of [['w', 'white'], ['b', 'black']]) {
      const moves = observation.moves.filter((move) => move.color === code);
      const counts = {};
      for (const move of moves) {
        const type = move.classification || 'unclassified';
        counts[type] = (counts[type] || 0) + 1;
      }
      const evals = moves.filter((move) => typeof move.evalBefore === 'number');
      const cpls = moves.filter((move) => typeof move.cpl === 'number');
      summary.sides[color] = {
        moves: moves.length,
        counts,
        suppliedAccuracy: observation.reviewSummaries?.[color]?.accuracy ?? null,
        suppliedAcpl: observation.reviewSummaries?.[color]?.acpl ?? null,
        meanCpl: cpls.length ? Number((cpls.reduce((sum, move) => sum + move.cpl, 0) / cpls.length).toFixed(2)) : null,
        positionsWithEval: evals.length
      };
    }
    return summary;
  });
  return {
    game,
    observations,
    comparison,
    statistics,
    comparisonNote: 'Each cell is one independent observation. Stable means the observations agreed; no consensus label is produced or stored.'
  };
}

function closeDatabase(db) {
  try { db.close(); } catch (_error) { /* already closed */ }
}

module.exports = {
  SCHEMA_SQL,
  closeDatabase,
  getDatasetInfo,
  getGame,
  importSnapshot,
  listGames,
  openDatabase
};
