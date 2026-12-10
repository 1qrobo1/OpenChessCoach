// Immutable, versioned dataset snapshots for collected Chessigma reviews.
//
// A snapshot is a directory written once and never modified:
//
//   <snapshotDir>/
//     manifest.json   counts, source description, per-game digests, file hash
//     games.ndjson    one JSON object per game (observations kept separate)
//
// The builder only READS the live Phase 6A collection. It refuses to write
// inside the source tree, and it records the SHA-256 of every observation file
// it consumed so an imported game can always be traced back to its evidence.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const {
  DEFAULT_TARGET_OBSERVATIONS,
  SNAPSHOT_SCHEMA,
  buildGameRecord,
  normalizeObservation,
  sha256
} = require('./chessigma');

function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, text, 'utf8');
  fs.renameSync(temp, file);
}

// Refuse to export from a file that changed while it was being read, and
// refuse anything still being written (a completion is checkpointed before the
// next review starts, but the mtime guard makes the assumption explicit).
async function readStableFile(file, { notNewerThan = Date.now() + 2000 } = {}) {
  const before = fs.statSync(file);
  if (before.mtimeMs > notNewerThan) throw new Error(`${file} is newer than the snapshot start`);
  const text = fs.readFileSync(file, 'utf8');
  const after = fs.statSync(file);
  if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
    throw new Error(`${file} changed while it was read; retry later`);
  }
  return { text, sha256: sha256(text), bytes: Buffer.byteLength(text), mtimeMs: before.mtimeMs };
}

function listGameKeys(observationsRoot) {
  return fs.readdirSync(observationsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * Build a snapshot from a directory of per-game observation folders.
 *
 * @param {object} options
 * @param {string} options.observationsRoot  e.g. phase6a/collection/module-observations/chesscom-sample-user
 * @param {string} options.datasetId         e.g. chesscom-sample-user
 * @param {string} options.outDir            destination snapshot directory
 * @param {string} options.version           dataset version label
 * @param {string} [options.pgnDir]          directory holding <gameKey>.pgn
 * @param {string} [options.sourceRoot]      human-readable provenance root
 * @param {number} [options.targetObservations=3]
 * @param {string[]} [options.gameKeys]      restrict to these games
 */
async function buildSnapshot(options) {
  const {
    observationsRoot,
    datasetId,
    outDir,
    version,
    pgnDir = null,
    sourceRoot = observationsRoot,
    targetObservations = DEFAULT_TARGET_OBSERVATIONS,
    gameKeys = null
  } = options;

  if (!observationsRoot || !datasetId || !outDir || !version) {
    throw new Error('observationsRoot, datasetId, outDir and version are required');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(version)) throw new Error('version may only contain A-Za-z0-9._-');
  if (isInside(observationsRoot, outDir)) {
    throw new Error('refusing to write a snapshot inside the live collection source');
  }
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) {
    throw new Error(`snapshot directory already exists and is not empty: ${outDir}`);
  }

  const snapshotStartedAt = new Date();
  const keys = gameKeys ? [...gameKeys].sort() : listGameKeys(observationsRoot);
  const manifestGames = [];
  const games = [];
  const rejected = [];
  const sourceDigests = [];
  const methodCounts = {};
  const classificationCounts = {};

  for (const gameKey of keys) {
    const dir = path.join(observationsRoot, gameKey);
    if (!fs.existsSync(dir)) {
      rejected.push({ gameKey, reason: 'observation directory missing' });
      continue;
    }
    const files = fs.readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
    if (!files.length) {
      rejected.push({ gameKey, reason: 'no observation files' });
      continue;
    }
    const observations = [];
    for (const name of files) {
      const file = path.join(dir, name);
      let read;
      try {
        read = await readStableFile(file, { notNewerThan: snapshotStartedAt.getTime() });
      } catch (error) {
        rejected.push({ gameKey, file: name, reason: String(error.message) });
        continue;
      }
      let raw;
      try {
        raw = JSON.parse(read.text);
      } catch (error) {
        rejected.push({ gameKey, file: name, reason: `invalid JSON: ${error.message}` });
        continue;
      }
      const result = normalizeObservation(raw, { datasetId, gameKey, targetObservations });
      if (!result.ok) {
        rejected.push({ gameKey, file: name, reason: result.errors.join('; ') });
        continue;
      }
      observations.push(result.observation);
      sourceDigests.push({
        gameKey,
        file: path.relative(sourceRoot, file).replace(/\\/g, '/'),
        sha256: read.sha256,
        bytes: read.bytes
      });
      methodCounts[result.observation.method] = (methodCounts[result.observation.method] || 0) + 1;
      for (const move of result.observation.moves) {
        if (move.classification) {
          classificationCounts[move.classification] = (classificationCounts[move.classification] || 0) + 1;
        }
      }
    }
    if (!observations.length) {
      rejected.push({ gameKey, reason: 'no valid observations' });
      continue;
    }
    let pgnFile = null;
    if (pgnDir && fs.existsSync(path.join(pgnDir, `${gameKey}.pgn`))) {
      pgnFile = path.relative(sourceRoot, path.join(pgnDir, `${gameKey}.pgn`)).replace(/\\/g, '/');
    }
    const game = buildGameRecord({ datasetId, gameKey, observations, targetObservations, pgnFile });
    games.push(game);
    manifestGames.push({
      gameKey,
      gameId: game.gameId,
      complete: game.complete,
      observationCount: game.observationCount,
      totalPlies: game.totalPlies,
      pgnSha256: game.pgnSha256,
      sha256: sha256(JSON.stringify(game))
    });
  }

  if (!games.length) throw new Error('no games could be exported');

  fs.mkdirSync(outDir, { recursive: true });
  const ndjson = `${games.map((game) => JSON.stringify(game)).join('\n')}\n`;
  writeFileAtomic(path.join(outDir, 'games.ndjson'), ndjson);

  const completeGames = games.filter((game) => game.complete).length;
  const manifest = {
    schema: SNAPSHOT_SCHEMA,
    datasetId,
    version,
    createdAt: snapshotStartedAt.toISOString(),
    source: {
      observationsRoot: String(sourceRoot).replace(/\\/g, '/'),
      pgnDir: pgnDir ? String(pgnDir).replace(/\\/g, '/') : null,
      targetObservations,
      note: 'Read-only export. The live Phase 6A collection was not modified.'
    },
    counts: {
      games: games.length,
      completeGames,
      partialGames: games.length - completeGames,
      observations: games.reduce((sum, game) => sum + game.observationCount, 0),
      completeObservations: games.reduce((sum, game) => sum + game.completeObservationCount, 0),
      moves: games.reduce((sum, game) => sum + game.observations.reduce((inner, observation) => inner + observation.moves.length, 0), 0)
    },
    observationMethods: methodCounts,
    classifications: classificationCounts,
    files: {
      gamesNdjson: { name: 'games.ndjson', sha256: sha256(ndjson), bytes: Buffer.byteLength(ndjson) }
    },
    games: manifestGames,
    sourceDigests,
    rejected
  };
  writeFileAtomic(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

/** Iterate snapshot games without loading the whole NDJSON file into memory. */
async function forEachSnapshotGame(snapshotDir, visitor) {
  const file = path.join(snapshotDir, 'games.ndjson');
  const stream = fs.createReadStream(file, { encoding: 'utf8' });
  const reader = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of reader) {
      if (!line.trim()) continue;
      await visitor(JSON.parse(line));
    }
  } finally {
    reader.close();
    stream.destroy();
  }
}

function readSnapshotManifest(snapshotDir) {
  return JSON.parse(fs.readFileSync(path.join(snapshotDir, 'manifest.json'), 'utf8'));
}

module.exports = {
  buildSnapshot,
  forEachSnapshotGame,
  readSnapshotManifest,
  readStableFile
};
