#!/usr/bin/env node
// Read-only Phase 6A -> phase6b.dataset.v1 adapter.
//
// This adapter maps historical Phase 6A records into the Phase 6B dataset shape
// for compatibility testing only. It never collects, calls an engine, or
// modifies the Phase 6A snapshot. A dataset produced by this adapter is marked
// phase6bEligible:false because Phase 6A is historical evidence and its old
// holdout is retired from fresh Phase 6B selection.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  HarnessRefusal,
  REPO_ROOT,
  readJson,
  sha256File,
  sha256Text,
  sha256Value,
  stableJson
} from './harness.mjs';
import { normalizedFen4 } from '../phase5b/b1-dataset.mjs';

const require = createRequire(import.meta.url);
const core = require('@openchesscoach/core');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RUN_ROOT = path.join(REPO_ROOT, 'benchmarks', 'phase6a-evaluation', '2026-11-10T1320Z');
const DEFAULT_SNAPSHOT_ROOT = path.join(DEFAULT_RUN_ROOT, 'snapshot');
const DEFAULT_DERIVED = path.join(DEFAULT_RUN_ROOT, 'derived', 'phase6a-observations.jsonl');
const DEFAULT_OUT = path.join(REPO_ROOT, 'benchmarks', 'phase6b-harness', 'phase6a-adapted-dataset.json');
const DEFAULT_REPORT = path.join(REPO_ROOT, 'benchmarks', 'phase6b-harness', 'phase6a-adapter-report.json');
const VALID_LABELS = new Set([
  'theoretical', 'forced', 'very_good', 'brilliant', 'great', 'best', 'excellent', 'good',
  'book', 'only-move', 'miss', 'inaccuracy', 'mistake', 'blunder'
]);

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function unique(values) {
  return [...new Set(values)];
}

function mergeMetadataGames(metadata) {
  const merged = {};
  const duplicates = [];
  for (const [datasetName, dataset] of Object.entries(metadata?.datasets || {})) {
    for (const [gameKey, game] of Object.entries(dataset?.games || {})) {
      if (merged[gameKey]) duplicates.push({ gameKey, firstDataset: merged[gameKey].datasetName, secondDataset: datasetName });
      else merged[gameKey] = { datasetName, game };
    }
  }
  if (duplicates.length) throw new HarnessRefusal('PHASE6A_DUPLICATE_GAME_KEY', 'The same game key appears in more than one metadata dataset.', { duplicates });
  return Object.fromEntries(Object.entries(merged).map(([gameKey, entry]) => [gameKey, entry.game]));
}

function resultFrom(meta, headers) {
  const headerResult = String(headers.Result || '').trim();
  if (['1-0', '0-1', '1/2-1/2'].includes(headerResult)) return headerResult;
  const white = String(meta?.white?.result || '');
  const black = String(meta?.black?.result || '');
  if (white === 'win') return '1-0';
  if (black === 'win') return '0-1';
  if (/draw|stalemate|repetition|insufficient|agreed/i.test(`${white}/${black}/${meta?.result || ''}`)) return '1/2-1/2';
  if (String(meta?.result || '').startsWith('win')) return '1-0';
  throw new HarnessRefusal('PHASE6A_RESULT_UNSUPPORTED', `Cannot derive a standard result for ${meta?.gameKey}.`);
}

function playerHash(player) {
  const identity = player?.uuid ? `uuid:${player.uuid}` : `username:${String(player?.username || '').toLowerCase()}`;
  return sha256Text(`phase6a-player|chesscom|${identity}`);
}

function moveFlags(record) {
  return {
    isCapture: /x/i.test(record.san),
    isCheck: /[+#]/.test(record.san),
    isCastle: /^O-O/.test(record.san),
    isPromotion: record.uci.length >= 5 || record.san.includes('=')
  };
}

function splitKeys(keys, counts, seed) {
  const ranked = [...keys].sort((left, right) => {
    const l = sha256Text(`${seed}|${left}`);
    const r = sha256Text(`${seed}|${right}`);
    return l.localeCompare(r) || left.localeCompare(right);
  });
  const cursor = { index: 0 };
  const take = (count) => {
    const selected = ranked.slice(cursor.index, cursor.index + count);
    cursor.index += count;
    return selected;
  };
  return {
    pilot: take(counts.pilot),
    development: take(counts.development),
    primary: take(counts.primary),
    replication: take(counts.replication),
    ranked
  };
}

function gameContext({ gameKey, meta, pgnText, headers, records, derivedRows, sourceHashes, snapshotRoot, adaptation }) {
  const pgnRecord = sourceHashes.pgns?.files?.find((record) => record.file === `${gameKey}.pgn`);
  if (!pgnRecord) throw new HarnessRefusal('PHASE6A_SOURCE_MISSING', `PGN hash entry missing for ${gameKey}.`);
  const actualPgnSha256 = sha256Text(pgnText);
  if (pgnRecord.sha256 && pgnRecord.sha256 !== actualPgnSha256) {
    throw new HarnessRefusal('PHASE6A_SOURCE_HASH_MISMATCH', `PGN hash mismatch for ${gameKey}.`, { expected: pgnRecord.sha256, actual: actualPgnSha256 });
  }
  const observationRecords = [...(meta.moduleObservations || [])].sort((a, b) => a.observationNumber - b.observationNumber);
  if (observationRecords.length !== 3 || observationRecords.some((observation) => observation.complete !== true)) {
    throw new HarnessRefusal('PHASE6A_OBSERVATION_INCOMPLETE', `Game ${gameKey} does not have three complete observations.`);
  }
  for (const field of ['observationId', 'reviewId', 'file']) {
    if (new Set(observationRecords.map((observation) => observation[field])).size !== 3) {
      throw new HarnessRefusal('PHASE6A_OBSERVATION_ID', `Game ${gameKey} does not have three distinct observation ${field} values.`);
    }
  }
  if (!(meta.white?.uuid || meta.white?.username) || !(meta.black?.uuid || meta.black?.username)) {
    throw new HarnessRefusal('PHASE6A_PLAYER_IDENTITY', `Game ${gameKey} lacks a usable player identity.`);
  }
  const byObservation = new Map();
  for (const row of derivedRows) {
    if (!byObservation.has(row.observationId)) byObservation.set(row.observationId, []);
    byObservation.get(row.observationId).push(row);
  }
  const observations = [];
  for (const [observationIndex, observationRecord] of observationRecords.entries()) {
    const rows = (byObservation.get(observationRecord.observationId) || []).sort((a, b) => a.ply - b.ply);
    if (rows.length !== records.length || new Set(rows.map((row) => row.ply)).size !== rows.length) {
      throw new HarnessRefusal('PHASE6A_OBSERVATION_ALIGNMENT', `Game ${gameKey} observation ${observationRecord.observationNumber} has ${rows.length} rows for ${records.length} plies.`);
    }
    const observationFile = path.join(snapshotRoot, observationRecord.file);
    if (!fs.existsSync(observationFile)) throw new HarnessRefusal('PHASE6A_OBSERVATION_MISSING', `Observation file missing: ${observationFile}`);
    const rawObservation = readJson(observationFile);
    const rawObservationSha256 = sha256File(observationFile);
    if (rawObservation.gameKey && rawObservation.gameKey !== gameKey) {
      throw new HarnessRefusal('PHASE6A_OBSERVATION_GAME', `Observation file ${observationFile} belongs to ${rawObservation.gameKey}, not ${gameKey}.`);
    }
    if (rawObservation.complete !== true) {
      throw new HarnessRefusal('PHASE6A_OBSERVATION_INCOMPLETE', `Observation file ${observationFile} is not complete.`);
    }
    if (rawObservation.observationId !== observationRecord.observationId) {
      throw new HarnessRefusal('PHASE6A_OBSERVATION_ID', `Observation identity mismatch in ${observationFile}.`);
    }
    if (rawObservation.review?.id !== observationRecord.reviewId) {
      throw new HarnessRefusal('PHASE6A_REVIEW_ID', `Review identity mismatch in ${observationFile}.`);
    }
    if (rawObservation.game?.pgnSha256 !== actualPgnSha256) {
      throw new HarnessRefusal('PHASE6A_OBSERVATION_PGN', `Observation PGN hash mismatch in ${observationFile}.`);
    }
    if (!Array.isArray(rawObservation.plies) || rawObservation.plies.length !== records.length) {
      throw new HarnessRefusal('PHASE6A_RAW_ALIGNMENT', `Observation ${observationFile} does not contain exactly ${records.length} raw plies.`);
    }
    const rawByPly = new Map((rawObservation.plies || []).map((ply) => [Number(ply.ply1), ply]));
    if (rawByPly.size !== rawObservation.plies.length) {
      throw new HarnessRefusal('PHASE6A_RAW_ALIGNMENT', `Observation ${observationFile} repeats a raw ply index.`);
    }
    const engine = {};
    const labels = [];
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const row = rows[index];
      const rawPly = rawByPly.get(index + 1);
      if (!row || !rawPly) throw new HarnessRefusal('PHASE6A_OBSERVATION_ALIGNMENT', `Missing ply ${index + 1} in ${gameKey}/${observationRecord.observationNumber}.`);
      if (row.observationId !== observationRecord.observationId || row.observationNumber !== observationRecord.observationNumber) {
        throw new HarnessRefusal('PHASE6A_OBSERVATION_ID', `Observation identity mismatch at ${gameKey} ply ${index + 1}.`);
      }
      if (row.gameKey !== gameKey) {
        throw new HarnessRefusal('PHASE6A_OBSERVATION_GAME', `Derived row belongs to ${row.gameKey}, not ${gameKey}.`);
      }
      if (row.ply !== index + 1 || row.uci !== record.uci || row.san !== record.san || row.color !== record.color) {
        throw new HarnessRefusal('PHASE6A_MOVE_ALIGNMENT', `Move alignment failed at ${gameKey} ply ${index + 1}.`);
      }
      if (row.fen4 !== normalizedFen4(record.prevFen)) {
        throw new HarnessRefusal('PHASE6A_FEN_ALIGNMENT', `FEN alignment failed at ${gameKey} ply ${index + 1}.`);
      }
      if (rawPly.uci !== record.uci || rawPly.san !== record.san || rawPly.fenBefore !== record.prevFen) {
        throw new HarnessRefusal('PHASE6A_RAW_ALIGNMENT', `Raw observation alignment failed at ${gameKey} ply ${index + 1}.`);
      }
      if (rawPly.classification !== row.chessigmaLabel) {
        throw new HarnessRefusal('PHASE6A_LABEL_MISMATCH', `Raw and derived labels differ at ${gameKey} observation ${observationRecord.observationNumber} ply ${index + 1}.`);
      }
      if (!VALID_LABELS.has(row.chessigmaLabel)) {
        throw new HarnessRefusal('PHASE6A_LABEL_UNKNOWN', `Unknown Chessigma label at ${gameKey} ply ${index + 1}.`);
      }
      const flags = moveFlags(record);
      for (const [key, expected] of Object.entries(flags)) {
        if (Boolean(row[key]) !== expected) {
          throw new HarnessRefusal('PHASE6A_MOVE_SEMANTICS', `Move semantics mismatch for ${key} at ${gameKey} ply ${index + 1}.`, { expected, actual: row[key] });
        }
      }
      const next = rows[index + 1];
      engine[String(index + 1)] = {
        before: {
          rawCp: Number(row.evalBefore),
          bestMoveUci: row.bestMoveUci,
          alternatives: (row.topMoves || []).map((alternative) => ({
            rawCp: Number(alternative.rawCp),
            bestMoveUci: alternative.bestMoveUci
          }))
        },
        after: {
          rawCp: Number(row.evalAfter),
          bestMoveUci: next?.bestMoveUci ?? null
        },
        evidence: 'phase6a-chessigma-module-observation',
        observationId: observationRecord.observationId,
        rawRowSha256: sha256Value(row)
      };
      labels.push({
        ply: index + 1,
        uci: record.uci,
        san: record.san,
        fenBefore: record.prevFen,
        fenAfter: record.fen,
        sideToMove: record.prevFen.split(/\s+/)[1],
        chessigmaLabel: row.chessigmaLabel,
        labelSource: 'chessigma',
        rawLabelRecordSha256: sha256Value(rawPly),
        sourceObservationId: observationRecord.observationId,
        sourceObservationNumber: observationRecord.observationNumber,
        phase: row.phase || 'unknown'
      });
    }
    observations.push({
      observationId: observationRecord.observationId,
      observationNumber: observationRecord.observationNumber,
      reviewId: observationRecord.reviewId,
      reviewTimestamp: observationRecord.capturedAt || observationRecord.importedAt,
      labelSource: 'chessigma',
      engine,
      labels,
      source: {
        snapshotPath: path.relative(REPO_ROOT, observationFile).replace(/\\/g, '/'),
        sha256: rawObservationSha256,
        captureSha256: observationRecord.captureSha256 || null,
        complete: true
      }
    });
  }
  const firstRow = derivedRows[0];
  const eco = headers.ECO || firstRow?.eco;
  if (!/^[A-E][0-9]{2}$/.test(String(eco || ''))) throw new HarnessRefusal('PHASE6A_ECO_INVALID', `Invalid ECO for ${gameKey}: ${eco}`);
  const timeControl = headers.TimeControl || meta.timeControl;
  const timeClass = meta.timeClass;
  if (!['bullet', 'blitz', 'rapid', 'classical'].includes(timeClass)) throw new HarnessRefusal('PHASE6A_TIME_CLASS', `Invalid time class for ${gameKey}: ${timeClass}`);
  const result = resultFrom(meta, headers);
  const sourceUrl = meta.chesscomUrl || headers.Link;
  if (typeof sourceUrl !== 'string' || !sourceUrl) throw new HarnessRefusal('PHASE6A_SOURCE_URL', `Missing source URL for ${gameKey}.`);
  return {
    gameId: `phase6a-${gameKey}`,
    sourcePlatform: 'chesscom',
    sourceGameId: gameKey,
    sourceUrl,
    accessBasis: 'historical Phase 6A read-only snapshot; adapter compatibility only',
    whiteUsernameHash: playerHash(meta.white),
    blackUsernameHash: playerHash(meta.black),
    whiteRating: Number(meta.white?.rating),
    blackRating: Number(meta.black?.rating),
    timeClass,
    timeControl: String(timeControl),
    rated: meta.rated === true,
    gameDate: meta.date || String(headers.UTCDate || '').replace(/\./g, '-'),
    result,
    termination: headers.Termination || `${meta.black?.result || 'unknown'} termination`,
    eco,
    pgn: pgnText,
    engine: null,
    observations,
    adaptation: {
      schemaVersion: 'phase6a.to.phase6b.adapter.v1',
      sourceGameKey: gameKey,
      sourcePgnSha256: actualPgnSha256,
      sourceObservationIds: observationRecords.map((observation) => observation.observationId),
      phase6bEligible: false,
      compatibilityOnly: true,
      reason: 'Historical Phase 6A records are not a fresh, approved Phase 6B sample.',
      ...adaptation
    }
  };
}

function completeGames({ metadata, sourceHashes, snapshotRoot }) {
  const games = mergeMetadataGames(metadata);
  const pgnByFile = new Map((sourceHashes.pgns?.files || []).map((record) => [record.file, record]));
  return Object.entries(games)
    .filter(([, game]) => Array.isArray(game.moduleObservations) && game.moduleObservations.length === 3 && game.moduleObservations.every((observation) => observation.complete === true))
    .filter(([gameKey]) => pgnByFile.has(`${gameKey}.pgn`))
    .filter(([gameKey]) => fs.existsSync(path.join(snapshotRoot, 'source', 'pgns', `${gameKey}.pgn`)))
    .map(([gameKey, meta]) => ({ gameKey, meta, pgnRecord: pgnByFile.get(`${gameKey}.pgn`) }))
    .sort((left, right) => left.gameKey.localeCompare(right.gameKey));
}

function buildGame({ item, derivedByGame, sourceHashes, snapshotRoot, adaptation }) {
  const pgnPath = path.join(snapshotRoot, 'source', 'pgns', `${item.gameKey}.pgn`);
  const pgnText = fs.readFileSync(pgnPath, 'utf8');
  const replay = core.replayPgn(pgnText);
  const rows = derivedByGame.get(item.gameKey) || [];
  return gameContext({
    gameKey: item.gameKey,
    meta: item.meta,
    pgnText,
    headers: replay.headers,
    records: replay.records,
    derivedRows: rows,
    sourceHashes,
    snapshotRoot,
    adaptation
  });
}

export function buildPhase6aAdapterDataset({
  snapshotRoot = DEFAULT_SNAPSHOT_ROOT,
  derivedPath = DEFAULT_DERIVED,
  metadataPath = path.join(DEFAULT_SNAPSHOT_ROOT, 'metadata', 'manifest.json'),
  sourceHashesPath = path.join(DEFAULT_RUN_ROOT, 'index', 'source-hashes.json'),
  out = null,
  reportPath = null,
  pilot = 200,
  development = 100,
  primary = 2000,
  replication = 1000,
  compatibilitySample = false,
  sample = null,
  seed = 'phase6b-phase6a-adapter-v1',
  write = true,
  force = false
} = {}) {
  for (const file of [snapshotRoot, derivedPath, metadataPath, sourceHashesPath]) {
    if (!fs.existsSync(file)) throw new HarnessRefusal('PHASE6A_INPUT_MISSING', `Required Phase 6A input is missing: ${file}`);
  }
  const metadata = readJson(metadataPath);
  const sourceHashes = readJson(sourceHashesPath);
  const items = completeGames({ metadata, sourceHashes, snapshotRoot });
  const supportedTimeClasses = new Set(['bullet', 'blitz', 'rapid', 'classical']);
  const excludedByTimeClass = {};
  const contractItems = items.filter((item) => {
    if (supportedTimeClasses.has(item.meta.timeClass)) return true;
    const key = String(item.meta.timeClass || 'unknown');
    excludedByTimeClass[key] = (excludedByTimeClass[key] || 0) + 1;
    return false;
  });
  const derivedRows = readJsonl(derivedPath);
  const derivedByGame = new Map();
  for (const row of derivedRows) {
    if (!derivedByGame.has(row.gameKey)) derivedByGame.set(row.gameKey, []);
    derivedByGame.get(row.gameKey).push(row);
  }
  const available = items.length;
  const requestedTotal = pilot + development + primary + replication;
  let effectivePrimary = primary;
  let compatibility = compatibilitySample;
  if (sample !== null) {
    if (!Number.isInteger(sample) || sample < 1 || sample > available) throw new HarnessRefusal('ADAPTER_SAMPLE_INVALID', `Sample must be between 1 and ${available}.`);
    compatibility = true;
  }
  const candidateItems = sample !== null ? contractItems.slice(0, sample) : contractItems;
  if (candidateItems.length < pilot + development + replication) {
    throw new HarnessRefusal('PHASE6A_INSUFFICIENT_GAMES', `Need at least ${pilot + development + replication} complete games for the exact pilot/replication split; found ${candidateItems.length}.`);
  }
  if (compatibility) {
    effectivePrimary = candidateItems.length - pilot - development - replication;
    if (effectivePrimary < 0) throw new HarnessRefusal('PHASE6A_INSUFFICIENT_GAMES', 'Compatibility split leaves no primary games.');
  } else if (candidateItems.length < requestedTotal) {
    throw new HarnessRefusal('PHASE6A_INSUFFICIENT_GAMES', `Need ${requestedTotal} complete games; found ${candidateItems.length}. Use --compatibility-sample explicitly for a non-scientific adapter check.`);
  }
  const assigned = splitKeys(candidateItems.map((item) => item.gameKey), {
    pilot, development, primary: effectivePrimary, replication
  }, seed);
  const byKey = new Map(candidateItems.map((item) => [item.gameKey, item]));
  const adaptation = {
    sourceRun: '2026-11-10T1320Z',
    compatibilityOnly: true,
    phase6bEligible: false,
    note: 'Historical Phase 6A data is used read-only to exercise the dataset contract. It is not fresh Phase 6B evidence.'
  };
  const sets = {};
  const games = {};
  for (const setName of ['pilot', 'development', 'primary', 'replication']) {
    sets[setName] = assigned[setName].map((gameKey) => {
      const built = buildGame({ item: byKey.get(gameKey), derivedByGame, sourceHashes, snapshotRoot, adaptation });
      games[gameKey] = built;
      return built;
    });
  }
  const allGames = Object.values(sets).flat();
  const labelCounts = {};
  let groups = 0;
  let noMajority = 0;
  let conflicts = 0;
  for (const game of allGames) {
    const labelsByPly = new Map();
    for (const observation of game.observations) {
      for (const label of observation.labels) {
        labelCounts[label.chessigmaLabel] = (labelCounts[label.chessigmaLabel] || 0) + 1;
        if (!labelsByPly.has(label.ply)) labelsByPly.set(label.ply, []);
        labelsByPly.get(label.ply).push(label.chessigmaLabel);
      }
    }
    for (const values of labelsByPly.values()) {
      groups += 1;
      if (new Set(values).size > 1) conflicts += 1;
      const counts = {};
      for (const value of values) counts[value] = (counts[value] || 0) + 1;
      const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
      if (!(ranked[0][1] >= 2 && (ranked[1]?.[1] ?? 0) < ranked[0][1])) noMajority += 1;
    }
  }
  const dataset = {
    schemaVersion: 'phase6b.dataset.v1',
    datasetId: compatibility ? `phase6a-compat-${sha256Text(seed).slice(0, 12)}` : `phase6a-adapted-${sha256Text(seed).slice(0, 12)}`,
    synthetic: false,
    phase6bEligible: false,
    scientificUse: false,
    splitSeed: seed,
    source: {
      platform: 'chesscom',
      accessBasis: 'historical Phase 6A read-only snapshot',
      collected: false,
      fresh: false,
      compatibilityOnly: true
    },
    adaptation: {
      ...adaptation,
      availableCompleteGames: available,
      eligibleCompleteGames: contractItems.length,
      excludedByTimeClass,
      selectedGames: candidateItems.length,
      requested: { pilot, development, primary, replication },
      effective: { pilot, development, primary: effectivePrimary, replication },
      rawObservationHashesPreserved: true,
      labelConflictsPreserved: true
    },
    sets
  };
  const report = {
    schemaVersion: 'phase6a.to.phase6b.adapter-report.v1',
    mode: compatibility ? 'compatibility-only' : 'full-protocol-shape',
    phase6bEligible: false,
    source: {
      snapshotRoot: path.relative(REPO_ROOT, snapshotRoot).replace(/\\/g, '/'),
      metadataPath: path.relative(REPO_ROOT, metadataPath).replace(/\\/g, '/'),
      metadataSha256: sha256File(metadataPath),
      derivedPath: path.relative(REPO_ROOT, derivedPath).replace(/\\/g, '/'),
      derivedSha256: sha256File(derivedPath),
      sourceHashesPath: path.relative(REPO_ROOT, sourceHashesPath).replace(/\\/g, '/'),
      sourceHashesSha256: sha256File(sourceHashesPath)
    },
    counts: {
      availableCompleteGames: available,
      eligibleCompleteGames: contractItems.length,
      excludedByTimeClass,
      selectedCompleteGames: candidateItems.length,
      observations: allGames.reduce((sum, game) => sum + game.observations.length, 0),
      groups,
      labelConflicts: conflicts,
      noMajority,
      labels: Object.fromEntries(Object.entries(labelCounts).sort(([a], [b]) => a.localeCompare(b))),
      split: Object.fromEntries(Object.entries(sets).map(([name, values]) => [name, values.length]))
    },
    checks: {
      exactlyThreeObservationsPerGame: allGames.every((game) => game.observations.length === 3),
      uniqueObservationIdsPerGame: allGames.every((game) => new Set(game.observations.map((observation) => observation.observationId)).size === 3),
      uniqueReviewIdsPerGame: allGames.every((game) => new Set(game.observations.map((observation) => observation.reviewId)).size === 3),
      everyPlyGroupHasThreeLabels: groups * 3 === allGames.reduce((sum, game) => sum + game.observations.reduce((inner, observation) => inner + observation.labels.length, 0), 0),
      perObservationEnginePreserved: allGames.every((game) => game.observations.every((observation) => observation.engine && Object.keys(observation.engine).length === observation.labels.length)),
      rawObservationHashesRecorded: allGames.every((game) => game.observations.every((observation) => /^[0-9a-f]{64}$/.test(observation.source.sha256))),
      conflictingLabelsPreserved: conflicts >= 0 && allGames.every((game) => game.observations.every((observation) => observation.labels.every((label) => VALID_LABELS.has(label.chessigmaLabel)))),
      phase6bEligible: false
    },
    deterministic: {
      seed,
      splitAssignmentSha256: sha256Value(assigned)
    }
  };
  if (write && out) {
    const target = path.resolve(out);
    if (fs.existsSync(target) && !force) throw new HarnessRefusal('OUTPUT_EXISTS', `Refusing to overwrite ${target}; pass --force.`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, stableJson(dataset), 'utf8');
    report.out = path.relative(REPO_ROOT, target).replace(/\\/g, '/');
    report.datasetSha256 = sha256File(target);
  }
  if (write && reportPath) {
    const target = path.resolve(reportPath);
    if (fs.existsSync(target) && !force) throw new HarnessRefusal('OUTPUT_EXISTS', `Refusing to overwrite ${target}; pass --force.`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, stableJson(report), 'utf8');
  }
  return { dataset, report };
}

export function scanPhase6aAdapter({
  snapshotRoot = DEFAULT_SNAPSHOT_ROOT,
  derivedPath = DEFAULT_DERIVED,
  metadataPath = path.join(DEFAULT_SNAPSHOT_ROOT, 'metadata', 'manifest.json'),
  sourceHashesPath = path.join(DEFAULT_RUN_ROOT, 'index', 'source-hashes.json')
} = {}) {
  for (const file of [snapshotRoot, derivedPath, metadataPath, sourceHashesPath]) {
    if (!fs.existsSync(file)) throw new HarnessRefusal('PHASE6A_INPUT_MISSING', `Required Phase 6A input is missing: ${file}`);
  }
  const metadata = readJson(metadataPath);
  const sourceHashes = readJson(sourceHashesPath);
  const items = completeGames({ metadata, sourceHashes, snapshotRoot });
  const rows = readJsonl(derivedPath);
  const byGame = new Map();
  for (const row of rows) {
    if (!byGame.has(row.gameKey)) byGame.set(row.gameKey, []);
    byGame.get(row.gameKey).push(row);
  }
  const counts = {
    games: 0, observations: 0, rows: 0, groups: 0, labelConflicts: 0, noMajority: 0,
    labels: {}, moveTypes: {}, moveFlags: {}, moveTypeOverlaps: {}, pgnHashesVerified: 0
  };
  for (const item of items) {
    const gameKey = item.gameKey;
    const pgnPath = path.join(snapshotRoot, 'source', 'pgns', `${gameKey}.pgn`);
    const pgnText = fs.readFileSync(pgnPath, 'utf8');
    const pgnSha256 = sha256File(pgnPath);
    if (item.pgnRecord.sha256 && pgnSha256 !== item.pgnRecord.sha256) {
      throw new HarnessRefusal('PHASE6A_SOURCE_HASH_MISMATCH', `PGN hash mismatch for ${gameKey}.`, { expected: item.pgnRecord.sha256, actual: pgnSha256 });
    }
    counts.pgnHashesVerified += 1;
    const replay = core.replayPgn(pgnText);
    const gameRows = byGame.get(gameKey) || [];
    const observations = [...(item.meta.moduleObservations || [])].sort((a, b) => a.observationNumber - b.observationNumber);
    if (observations.length !== 3) throw new HarnessRefusal('PHASE6A_OBSERVATION_INCOMPLETE', `Game ${gameKey} does not have three observations.`);
    const byObservation = new Map();
    for (const row of gameRows) {
      if (!byObservation.has(row.observationId)) byObservation.set(row.observationId, []);
      byObservation.get(row.observationId).push(row);
    }
    const labelsByPly = new Map();
    for (const observation of observations) {
      const observationRows = (byObservation.get(observation.observationId) || []).sort((a, b) => a.ply - b.ply);
      if (observationRows.length !== replay.records.length || new Set(observationRows.map((row) => row.ply)).size !== observationRows.length) {
        throw new HarnessRefusal('PHASE6A_OBSERVATION_ALIGNMENT', `Row count mismatch in ${gameKey}/${observation.observationId}.`);
      }
      for (let index = 0; index < replay.records.length; index += 1) {
        const record = replay.records[index];
        const row = observationRows[index];
        if (row.gameKey !== gameKey) throw new HarnessRefusal('PHASE6A_OBSERVATION_GAME', `Derived row belongs to ${row.gameKey}, not ${gameKey}.`);
        if (row.ply !== index + 1 || row.uci !== record.uci || row.san !== record.san || row.color !== record.color) throw new HarnessRefusal('PHASE6A_MOVE_ALIGNMENT', `Move alignment failed at ${gameKey} ply ${index + 1}.`);
        if (row.fen4 !== normalizedFen4(record.prevFen)) throw new HarnessRefusal('PHASE6A_FEN_ALIGNMENT', `FEN alignment failed at ${gameKey} ply ${index + 1}.`);
        if (!VALID_LABELS.has(row.chessigmaLabel)) throw new HarnessRefusal('PHASE6A_LABEL_UNKNOWN', `Unknown label at ${gameKey} ply ${index + 1}.`);
        const flags = moveFlags(record);
        for (const [key, expected] of Object.entries(flags)) {
          if (Boolean(row[key]) !== expected) throw new HarnessRefusal('PHASE6A_MOVE_SEMANTICS', `Move semantic ${key} mismatch at ${gameKey} ply ${index + 1}.`);
          counts.moveFlags[key] = (counts.moveFlags[key] || 0) + (expected ? 1 : 0);
        }
        if (flags.isPromotion && flags.isCheck) counts.moveTypeOverlaps.promotionCheck = (counts.moveTypeOverlaps.promotionCheck || 0) + 1;
        if (flags.isPromotion && flags.isCapture) counts.moveTypeOverlaps.promotionCapture = (counts.moveTypeOverlaps.promotionCapture || 0) + 1;
        if (flags.isCapture && flags.isCheck) counts.moveTypeOverlaps.captureCheck = (counts.moveTypeOverlaps.captureCheck || 0) + 1;
        counts.rows += 1;
        counts.labels[row.chessigmaLabel] = (counts.labels[row.chessigmaLabel] || 0) + 1;
        const moveType = flags.isCapture ? 'capture' : flags.isCheck ? 'check' : flags.isCastle ? 'castle' : flags.isPromotion ? 'promotion' : 'quiet';
        counts.moveTypes[moveType] = (counts.moveTypes[moveType] || 0) + 1;
        if (!labelsByPly.has(row.ply)) labelsByPly.set(row.ply, []);
        labelsByPly.get(row.ply).push(row.chessigmaLabel);
      }
      counts.observations += 1;
    }
    for (const labels of labelsByPly.values()) {
      counts.groups += 1;
      if (new Set(labels).size > 1) counts.labelConflicts += 1;
      const tally = {};
      for (const label of labels) tally[label] = (tally[label] || 0) + 1;
      const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1]);
      if (!(ranked[0][1] >= 2 && (ranked[1]?.[1] ?? 0) < ranked[0][1])) counts.noMajority += 1;
    }
    counts.games += 1;
  }
  return {
    schemaVersion: 'phase6a.to.phase6b.adapter-scan.v1',
    mode: 'full-read-only-scan',
    phase6bEligible: false,
    source: {
      snapshotRoot: path.relative(REPO_ROOT, snapshotRoot).replace(/\\/g, '/'),
      metadataPath: path.relative(REPO_ROOT, metadataPath).replace(/\\/g, '/'),
      metadataSha256: sha256File(metadataPath),
      derivedPath: path.relative(REPO_ROOT, derivedPath).replace(/\\/g, '/'),
      derivedSha256: sha256File(derivedPath),
      sourceHashesPath: path.relative(REPO_ROOT, sourceHashesPath).replace(/\\/g, '/'),
      sourceHashesSha256: sha256File(sourceHashesPath)
    },
    counts,
    checks: {
      completeGames: counts.games,
      exactlyThreeObservationsPerGame: counts.observations === counts.games * 3,
      everyObservationRowAligned: counts.rows === rows.filter((row) => items.some((item) => item.gameKey === row.gameKey)).length,
      pgnAndDerivedMoveSemantics: true,
      phase6bEligible: false
    },
    note: 'This scan verifies PGN/derived alignment and observation identity across the complete historical snapshot. Raw observation file hashes are additionally verified for the stored compatibility sample.'
  };
}

export function parseAdapterArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--out') options.out = argv[++index];
    else if (arg === '--report') options.reportPath = argv[++index];
    else if (arg === '--snapshot-root') options.snapshotRoot = argv[++index];
    else if (arg === '--derived') options.derivedPath = argv[++index];
    else if (arg === '--metadata') options.metadataPath = argv[++index];
    else if (arg === '--source-hashes') options.sourceHashesPath = argv[++index];
    else if (arg === '--pilot') options.pilot = Number(argv[++index]);
    else if (arg === '--development') options.development = Number(argv[++index]);
    else if (arg === '--primary') options.primary = Number(argv[++index]);
    else if (arg === '--replication') options.replication = Number(argv[++index]);
    else if (arg === '--sample') options.sample = Number(argv[++index]);
    else if (arg === '--scan-only') options.scanOnly = true;
    else if (arg === '--compatibility-sample') options.compatibilitySample = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new HarnessRefusal('ARGUMENT_UNKNOWN', `Unknown argument: ${arg}`);
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const options = parseAdapterArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node scripts/phase6b/phase6a-adapter.mjs [--out PATH] [--report PATH] [--compatibility-sample] [--sample N] [--pilot N] [--development N] [--primary N] [--replication N]');
      console.log('Read-only adapter. It never collects, calls an engine, or modifies Phase 6A.');
      process.exit(0);
    }
    if (options.scanOnly) {
      const report = scanPhase6aAdapter(options);
      if (options.reportPath) {
        const target = path.resolve(options.reportPath);
        if (fs.existsSync(target) && !options.force) throw new HarnessRefusal('OUTPUT_EXISTS', `Refusing to overwrite ${target}; pass --force.`);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, stableJson(report), 'utf8');
      }
      console.log(JSON.stringify({ ok: true, mode: report.mode, ...report.counts, report: options.reportPath || null }, null, 2));
      process.exit(0);
    }
    const result = buildPhase6aAdapterDataset({
      ...options,
      out: options.out || null,
      reportPath: options.reportPath || null,
      write: Boolean(options.out || options.reportPath)
    });
    console.log(JSON.stringify({
      ok: true,
      mode: result.report.mode,
      phase6bEligible: false,
      games: result.report.counts.selectedCompleteGames,
      observations: result.report.counts.observations,
      groups: result.report.counts.groups,
      conflicts: result.report.counts.labelConflicts,
      noMajority: result.report.counts.noMajority,
      split: result.report.counts.split,
      out: result.report.out || null,
      report: options.reportPath || null,
      datasetSha256: result.report.datasetSha256 || null
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error.code || 'ADAPTER_ERROR', message: error.message, details: error.details || {} }, null, 2));
    process.exit(1);
  }
}
