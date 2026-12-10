// Dataset-backed report card: HTTP surface.
//
// Read-only by construction. The router opens the imported SQLite copy with
// `readOnly: true`, never starts Stockfish, never writes a row, and never reads
// a PGN file or a protected data path.
//
// Namespace ownership (see workstreams.js): /api/report-card/* is this lane.
'use strict';

const express = require('express');
const {
  DEFAULT_DB_PATH,
  listPlayers,
  loadPlayerDataset,
  openReadOnlyDatabase,
  readDatasetMeta
} = require('./metrics');
const { buildReport } = require('./dimensions');

const TIME_CONTROLS = Object.freeze(['all', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence', 'unknown']);
const PERIODS = Object.freeze({ all: null, '90d': 90, '12m': 365, '24m': 730 });
const DEFAULT_RECENT_WINDOW = 10;
const MAX_PLAYER_NAME = 64;

function daysAgo(dateIso, days) {
  const date = new Date(`${dateIso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function createReportCardRouter({ dbPath = process.env.OCC_DATASET_DB || DEFAULT_DB_PATH, open = openReadOnlyDatabase, now = () => new Date() } = {}) {
  const router = express.Router();
  let database = null;
  let failure = null;

  const getDatabase = () => {
    if (database) return database;
    if (failure) return null;
    try {
      database = open(dbPath);
    } catch (error) {
      failure = {
        status: 503,
        error: error.message || 'The collected dataset could not be opened.',
        hint: error.hint || 'Run `npm run dataset:snapshot` then `npm run dataset:import --workspace @openchesscoach/api`.'
      };
      return null;
    }
    return database;
  };

  const unavailable = (res) => res.status(failure.status).json({
    error: failure.error,
    ...(failure.hint ? { hint: failure.hint } : {})
  });

  router.get('/api/report-card/players', (req, res) => {
    const db = getDatabase();
    if (!db) return unavailable(res);
    try {
      res.set('Cache-Control', 'no-store');
      res.json({ players: listPlayers(db, req.query.limit) });
    } catch (error) {
      res.status(500).json({ error: error.message || 'Could not list players from the collected dataset.' });
    }
  });

  router.get('/api/report-card', (req, res) => {
    const db = getDatabase();
    if (!db) return unavailable(res);

    const requestedPlayer = String(req.query.player ?? '').trim();
    if (requestedPlayer.length > MAX_PLAYER_NAME) {
      return res.status(400).json({ error: `player must be ${MAX_PLAYER_NAME} characters or fewer` });
    }
    const timeControl = String(req.query.timeControl ?? 'all');
    if (!TIME_CONTROLS.includes(timeControl)) {
      return res.status(400).json({ error: `timeControl must be one of ${TIME_CONTROLS.join(', ')}` });
    }
    const period = String(req.query.period ?? 'all');
    if (!(period in PERIODS)) {
      return res.status(400).json({ error: `period must be one of ${Object.keys(PERIODS).join(', ')}` });
    }
    const recentWindow = Number(req.query.recent ?? DEFAULT_RECENT_WINDOW);
    if (!Number.isInteger(recentWindow) || recentWindow < 3 || recentWindow > 50) {
      return res.status(400).json({ error: 'recent must be an integer from 3 to 50' });
    }

    try {
      const roster = listPlayers(db, 100);
      const player = requestedPlayer || roster[0]?.name || '';
      if (!player) {
        return res.status(409).json({
          error: 'The collected dataset holds no games yet.',
          hint: 'Run the dataset importer, then reload this report.'
        });
      }
      const known = roster.some((entry) => entry.name.toLowerCase() === player.toLowerCase());
      if (!known) {
        return res.status(404).json({
          error: `No games are stored for "${player}".`,
          players: roster.slice(0, 10).map((entry) => entry.name)
        });
      }

      const started = Date.now();
      const loaded = loadPlayerDataset(db, player);
      const dataset = readDatasetMeta(db);

      // Periods are measured back from the most recent stored game so the same
      // request returns the same window regardless of the wall clock.
      const lastDate = loaded.coverage.lastDate;
      const cutoff = PERIODS[period] === null || !lastDate ? null : daysAgo(lastDate, PERIODS[period]);
      const games = loaded.games.filter((game) => {
        if (timeControl !== 'all' && (game.timeControl?.category || 'unknown') !== timeControl) return false;
        if (cutoff && (!game.date || game.date < cutoff)) return false;
        return true;
      });
      const includedKeys = new Set(games.map((game) => game.gameKey));
      const evidence = loaded.evidence.filter((row) => includedKeys.has(row.gameKey));

      const report = buildReport({
        games,
        evidence,
        coverage: loaded.coverage,
        player,
        dataset,
        filters: { timeControl, period, recentWindow, cutoff },
        now
      });

      const coverage = {
        ...loaded.coverage,
        games: games.length,
        observationsUsed: games.length,
        filteredOut: loaded.games.length - games.length,
        firstDate: games.map((game) => game.date).filter(Boolean).sort()[0] || null,
        lastDate: games.map((game) => game.date).filter(Boolean).sort().slice(-1)[0] || null
      };

      res.set('Cache-Control', 'no-store');
      res.set('X-Report-Card-Ms', String(Date.now() - started));
      res.json({ ...report, coverage });
    } catch (error) {
      if (res.headersSent) return;
      res.status(500).json({ error: error.message || 'Could not build the report card.' });
    }
  });

  router.close = () => {
    if (database) { try { database.close(); } catch (_error) { /* already closed */ } }
    database = null;
  };
  return router;
}

module.exports = { DEFAULT_RECENT_WINDOW, PERIODS, TIME_CONTROLS, createReportCardRouter };
