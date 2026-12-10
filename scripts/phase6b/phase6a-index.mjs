#!/usr/bin/env node
// Read-only Phase 6A position index builder.
// This does not read labels as a Phase 6B dataset, does not collect, and does
// not modify the Phase 6A snapshot. It produces a separate derived artifact
// containing only hashes, move identities, and normalized FEN4 positions.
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
  stableJson,
  writeJsonExclusive
} from './harness.mjs';
import { normalizedFen4 } from '../phase5b/b1-dataset.mjs';

const require = createRequire(import.meta.url);
const core = require('@openchesscoach/core');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RUN_ROOT = path.join(REPO_ROOT, 'benchmarks', 'phase6a-evaluation', '2026-11-10T1320Z');
const DEFAULT_SNAPSHOT_ROOT = path.join(DEFAULT_RUN_ROOT, 'snapshot');
const DEFAULT_OUT = path.join(REPO_ROOT, 'benchmarks', 'phase6b-harness', 'phase6a-position-index.json');

function unique(values) {
  return [...new Set(values)];
}

function sourceIdsFor(meta, gameKey) {
  const ids = [gameKey, meta?.chesscomUuid, ...(meta?.chessigmaGameIds || []), ...(meta?.sourceKeys || [])];
  if (meta?.registration?.gameId) ids.push(meta.registration.gameId);
  return unique(ids.filter((value) => typeof value === 'string' && value));
}

function sourceUrlsFor(meta) {
  return unique([meta?.chesscomUrl, meta?.registration?.gameUrl].filter((value) => typeof value === 'string' && value));
}

export function buildPhase6aIndex({
  snapshotRoot = DEFAULT_SNAPSHOT_ROOT,
  out = DEFAULT_OUT,
  sourceHashesPath = path.join(path.dirname(snapshotRoot), 'index', 'source-hashes.json'),
  metadataPath = path.join(snapshotRoot, 'metadata', 'manifest.json'),
  write = true
} = {}) {
  if (!fs.existsSync(snapshotRoot)) throw new HarnessRefusal('PHASE6A_SNAPSHOT_MISSING', `Phase 6A snapshot not found: ${snapshotRoot}`);
  if (!fs.existsSync(sourceHashesPath)) throw new HarnessRefusal('PHASE6A_SOURCE_HASHES_MISSING', `Phase 6A source hashes not found: ${sourceHashesPath}`);
  if (!fs.existsSync(metadataPath)) throw new HarnessRefusal('PHASE6A_METADATA_MISSING', `Phase 6A metadata manifest not found: ${metadataPath}`);

  const sourceHashes = readJson(sourceHashesPath);
  const metadata = readJson(metadataPath);
  const datasets = metadata.datasets || {};
  const metaGames = Object.assign({}, ...Object.values(datasets).map((dataset) => dataset.games || {}));
  const pgnRecords = sourceHashes.pgns?.files;
  if (!Array.isArray(pgnRecords) || pgnRecords.length === 0) {
    throw new HarnessRefusal('PHASE6A_PGNS_MISSING', 'source-hashes.json does not contain a non-empty pgns.files list.');
  }

  const index = {
    pgnSha256: new Set(),
    moveSequenceSha256: new Set(),
    first20Uci: new Set(),
    identityKeys: new Set(),
    sourceGameIds: new Set(),
    sourceUrls: new Set(),
    allFen4: new Set(),
    postOpeningFen4: new Set()
  };
  const games = [];
  const duplicatePgn = [];
  const seenPgn = new Map();
  const errors = [];
  let rawPositions = 0;
  let rawPostOpeningPositions = 0;

  for (const record of pgnRecords) {
    const filename = String(record.file || '');
    if (!filename.endsWith('.pgn')) {
      errors.push({ file: filename, reason: 'not-a-pgn' });
      continue;
    }
    const gameKey = filename.slice(0, -4);
    const filePath = path.join(snapshotRoot, 'source', 'pgns', filename);
    if (!fs.existsSync(filePath)) {
      errors.push({ file: filename, reason: 'missing-file' });
      continue;
    }
    const actualSha256 = sha256File(filePath);
    if (record.sha256 && actualSha256 !== record.sha256) {
      errors.push({ file: filename, reason: 'source-hash-mismatch', expected: record.sha256, actual: actualSha256 });
      continue;
    }
    const pgnText = fs.readFileSync(filePath, 'utf8');
    let replay;
    try {
      replay = core.replayPgn(pgnText);
    } catch (error) {
      errors.push({ file: filename, reason: 'pgn-replay-failed', message: error.message });
      continue;
    }
    const records = replay.records || [];
    if (!records.length) {
      errors.push({ file: filename, reason: 'pgn-empty' });
      continue;
    }
    const allFen4 = unique(records.map((move) => normalizedFen4(move.prevFen)));
    const postOpeningFen4 = unique(records.slice(20).map((move) => normalizedFen4(move.prevFen)));
    const first20Uci = records.slice(0, 20).map((move) => move.uci).join(' ');
    const moveSequence = records.map((move) => move.uci).join(' ');
    const pgnSha256 = sha256Text(pgnText);
    const moveSequenceSha256 = sha256Text(moveSequence);
    const sourceIds = sourceIdsFor(metaGames[gameKey], gameKey);
    const sourceUrls = sourceUrlsFor(metaGames[gameKey]);
    const identityKeys = sourceIds.map((id) => `chesscom|${id}`);

    index.pgnSha256.add(pgnSha256);
    index.moveSequenceSha256.add(moveSequenceSha256);
    index.first20Uci.add(first20Uci);
    for (const id of sourceIds) index.sourceGameIds.add(id);
    for (const url of sourceUrls) index.sourceUrls.add(url);
    for (const key of identityKeys) index.identityKeys.add(key);
    for (const fen4 of allFen4) index.allFen4.add(fen4);
    for (const fen4 of postOpeningFen4) index.postOpeningFen4.add(fen4);
    rawPositions += records.length;
    rawPostOpeningPositions += records.slice(20).length;

    if (seenPgn.has(pgnSha256)) duplicatePgn.push({ gameKey, duplicateOf: seenPgn.get(pgnSha256) });
    else seenPgn.set(pgnSha256, gameKey);

    games.push({
      gameKey,
      pgnFile: filename,
      pgnSha256,
      bytes: record.bytes ?? null,
      plies: records.length,
      first20Uci,
      moveSequenceSha256,
      sourceIds,
      sourceUrls,
      allFen4,
      postOpeningFen4
    });
  }

  if (errors.length) throw new HarnessRefusal('PHASE6A_INDEX_BUILD_FAILED', 'Phase 6A index is incomplete.', { errors });
  const result = {
    schemaVersion: 'phase6b.phase6a-index.v1',
    generatedAt: sourceHashes.generatedAt || null,
    derived: true,
    readOnlySource: true,
    source: {
      snapshotRoot: path.relative(REPO_ROOT, snapshotRoot),
      snapshotManifest: path.relative(REPO_ROOT, path.join(snapshotRoot, 'snapshot-manifest.json')),
      sourceHashes: path.relative(REPO_ROOT, sourceHashesPath),
      sourceHashesSha256: sha256File(sourceHashesPath),
      metadata: path.relative(REPO_ROOT, metadataPath),
      metadataSha256: sha256File(metadataPath),
      pgnFiles: pgnRecords.length
    },
    counts: {
      games: games.length,
      rawPositions,
      uniquePositions: index.allFen4.size,
      rawPostOpeningPositions,
      uniquePostOpeningPositions: index.postOpeningFen4.size,
      duplicatePgns: duplicatePgn.length
    },
    duplicatePgn,
    games,
    pgnSha256: [...index.pgnSha256].sort(),
    moveSequenceSha256: [...index.moveSequenceSha256].sort(),
    first20Uci: [...index.first20Uci].sort(),
    identityKeys: [...index.identityKeys].sort(),
    sourceGameIds: [...index.sourceGameIds].sort(),
    sourceUrls: [...index.sourceUrls].sort(),
    allFen4: [...index.allFen4].sort(),
    postOpeningFen4: [...index.postOpeningFen4].sort()
  };
  if (write) writeJsonExclusive(out, result);
  return result;
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--snapshot-root') options.snapshotRoot = argv[++index];
    else if (arg === '--out') options.out = argv[++index];
    else if (arg === '--source-hashes') options.sourceHashesPath = argv[++index];
    else if (arg === '--metadata') options.metadataPath = argv[++index];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new HarnessRefusal('ARGUMENT_UNKNOWN', `Unknown argument: ${arg}`);
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node scripts/phase6b/phase6a-index.mjs [--snapshot-root PATH] [--source-hashes PATH] [--metadata PATH] [--out PATH]');
      console.log('Builds a read-only Phase 6A position index; it never collects or modifies the snapshot.');
      process.exit(0);
    }
    const result = buildPhase6aIndex(options);
    console.log(JSON.stringify({ ok: true, out: options.out || DEFAULT_OUT, games: result.counts.games, uniquePositions: result.counts.uniquePositions, uniquePostOpeningPositions: result.counts.uniquePostOpeningPositions, duplicatePgns: result.counts.duplicatePgns }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error.code || 'INDEX_ERROR', message: error.message, details: error.details || {} }, null, 2));
    process.exit(1);
  }
}
