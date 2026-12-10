#!/usr/bin/env node
// Phase 6B dry-run-only collection and validation harness.
// It never starts a collector, invokes an engine, or writes a dataset.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { sha256Buffer, normalizedFen4 } from '../phase5b/b1-dataset.mjs';

const require = createRequire(import.meta.url);
const { Chess } = require('chess.js');
const core = require('@openchesscoach/core');

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const HARNESS_VERSION = '1.1.0';
export const DEFAULT_FREEZE_PATH = path.join(REPO_ROOT, 'docs', 'research', 'phase6b', 'PHASE6B-EVIDENCE-FREEZE.json');
export const EXPECTED_FREEZE_SHA256 = '459e3b6607b1357bea459fcd8815ef6306b512026af3f8733ece09a63b54b982';
export const HARNESS_SCHEMA = 'phase6b.harness.v1';
export const VALIDATION_SCHEMA = 'phase6b.validation.v1';
export const CANDIDATE_IDS = Object.freeze(['P0-current', 'C5-precision-filter']);
export const GATE_NAMES = Object.freeze(['G1', 'G2', 'G3', 'G4']);
export const SET_NAMES = Object.freeze(['pilot', 'development', 'primary', 'replication']);
export const LABELS = Object.freeze([
  'book', 'only-move', 'miss', 'brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder',
  // Phase 6A's Chessigma stream uses these additional historical labels.
  'theoretical', 'forced', 'very_good'
]);

export class HarnessRefusal extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'HarnessRefusal';
    this.code = code;
    this.details = details;
  }
}

const freezeDeep = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) freezeDeep(item);
  }
  return value;
};

export const DEFAULT_REQUIREMENTS = freezeDeep({
  minimumGames: 2000,
  maximumPrimaryGames: 3000,
  requireNonEmptySets: true,
  exactSetSizes: { pilot: 200, replication: 1000 },
  minimumObservations: 6000,
  minimumMajorityPositives: 150,
  minimumStrictPositives: 120,
  requirePhase6aIndex: true,
  ratingBands: [
    { label: '<800', min: 0.15, max: 0.30 },
    { label: '800-1199', min: 0.15, max: 0.30 },
    { label: '1200-1599', min: 0.15, max: 0.30 },
    { label: '1600-1999', min: 0.15, max: 0.30 },
    { label: '2000+', min: 0.10, max: null }
  ],
  timeClassMinimums: { bullet: 0.15, blitz: 0.20, rapid: 0.15, classical: 0.05 },
  maxTimeClass: 0.50,
  colorMin: 0.45,
  colorMax: 0.55,
  outcomeMin: 0.20,
  outcomeMax: 0.45,
  ecoMaxCode: 0.05,
  ecoFamilyMax: 0.12,
  ecoMinDistinct: 80,
  playerMaxFraction: 0.01,
  minDistinctPlayers: 300,
  maxPlayerPair: 0.005,
  sourceMaxFraction: 0.10,
  monthMax: 0.25
});

export const SYNTHETIC_TEST_REQUIREMENTS = freezeDeep({
  ...DEFAULT_REQUIREMENTS,
  minimumGames: 8,
  maximumPrimaryGames: 3000,
  requireNonEmptySets: true,
  exactSetSizes: { pilot: 2, replication: 2 },
  minimumObservations: 24,
  minimumMajorityPositives: 1,
  minimumStrictPositives: 1,
  requirePhase6aIndex: false,
  ratingBands: [
    { label: '<800', min: 0, max: 1 },
    { label: '800-1199', min: 0, max: 1 },
    { label: '1200-1599', min: 0, max: 1 },
    { label: '1600-1999', min: 0, max: 1 },
    { label: '2000+', min: 0, max: 1 }
  ],
  timeClassMinimums: { bullet: 0, blitz: 0, rapid: 0, classical: 0 },
  maxTimeClass: 1,
  colorMin: 0,
  colorMax: 1,
  outcomeMin: 0,
  outcomeMax: 1,
  ecoMaxCode: 1,
  ecoFamilyMax: 1,
  ecoMinDistinct: 1,
  playerMaxFraction: 1,
  minDistinctPlayers: 1,
  maxPlayerPair: 1,
  sourceMaxFraction: 1,
  monthMax: 1
});

export function sha256Text(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function sha256Value(value) {
  return sha256Text(stableJson(value));
}

export function stableJson(value) {
  const sort = (item) => {
    if (Array.isArray(item)) return item.map(sort);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, sort(item[key])]));
    }
    return item;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJsonExclusive(file, value) {
  const target = path.resolve(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, stableJson(value), { encoding: 'utf8', flag: 'wx' });
  return target;
}

function resolveArtifact(file, repoRoot) {
  return path.isAbsolute(file) ? file : path.resolve(repoRoot, file);
}

function evidenceSpecs(freeze) {
  const specs = [];
  const add = (id, file, expected, role) => {
    if (!file || !expected) throw new HarnessRefusal('EVIDENCE_FREEZE_INCOMPLETE', `Freeze entry ${id} lacks a path or hash.`);
    specs.push({ id, file, expected, role });
  };
  add('p0', freeze.p0?.path, freeze.p0?.sha256, 'production classifier');
  add('c5', freeze.c5?.sourcePath, freeze.c5?.sourceSha256, 'frozen C5 implementation');
  add('phase6a-snapshot', freeze.phase6a?.snapshotManifestPath, freeze.phase6a?.snapshotManifestSha256, 'Phase 6A snapshot manifest');
  add('phase6a-run', freeze.phase6a?.runRecordPath, freeze.phase6a?.runRecordSha256, 'Phase 6A run record');
  add('phase6a-source-hashes', freeze.phase6a?.sourceHashesPath, freeze.phase6a?.sourceHashesSha256, 'Phase 6A source hashes');
  add('phase6a-eval-checksums', freeze.phase6aOutputs?.checksumManifestPath, freeze.phase6aOutputs?.checksumManifestSha256, 'Phase 6A Chessigma checksum manifest');
  add('phase6a-report', freeze.phase6aOutputs?.reportPath, freeze.phase6aOutputs?.reportSha256, 'Phase 6A Chessigma report');
  add('phase6a-prior-checksums', freeze.phase6aOutputs?.priorEvaluationChecksumsPath, freeze.phase6aOutputs?.priorEvaluationChecksumsSha256, 'Phase 6A prior evaluation checksums');
  add('phase6a-precedence-checksums', freeze.phase6aOutputs?.followupPrecedenceChecksumsPath, freeze.phase6aOutputs?.followupPrecedenceChecksumsSha256, 'Phase 6A precedence checksums');
  add('phase6a-verification-checksums', freeze.phase6aOutputs?.followupVerificationChecksumsPath, freeze.phase6aOutputs?.followupVerificationChecksumsSha256, 'Phase 6A verification checksums');
  add('b1-dataset', freeze.b1?.datasetPath, freeze.b1?.datasetSha256, 'fixed B1 dataset');
  add('b1-companion', freeze.b1?.companionPath, freeze.b1?.companionSha256, 'fixed B1 companion');
  add('b1-cache', freeze.b1?.cachePath, freeze.b1?.cacheSha256, 'fixed B1 cache');
  add('b1-baseline-results', freeze.b1?.baselineResultsPath, freeze.b1?.baselineResultsSha256, 'fixed B1 baseline results');
  add('b1-labels', freeze.b1?.labelsPath, freeze.b1?.labelsSha256, 'fixed B1 labels');
  add('b1-observations', freeze.b1?.observationsPath, freeze.b1?.observationsSha256, 'fixed B1 observations');
  add('b1-report', freeze.b1?.baselineReportPath, freeze.b1?.baselineReportSha256, 'fixed B1 report');
  return specs;
}

export function verifyEvidence({
  freezePath = DEFAULT_FREEZE_PATH,
  freeze = null,
  repoRoot = REPO_ROOT,
  expectedFreezeSha256 = EXPECTED_FREEZE_SHA256
} = {}) {
  let document = freeze;
  let actualFreezeHash = null;
  if (!document) {
    const target = path.resolve(freezePath);
    if (!fs.existsSync(target)) throw new HarnessRefusal('EVIDENCE_FREEZE_MISSING', `Evidence freeze not found: ${target}`);
    actualFreezeHash = sha256File(target);
    if (expectedFreezeSha256 && actualFreezeHash !== expectedFreezeSha256) {
      throw new HarnessRefusal('EVIDENCE_FREEZE_MISMATCH', 'Evidence freeze document hash does not match the pinned trust anchor.', {
        expectedSha256: expectedFreezeSha256,
        actualSha256: actualFreezeHash
      });
    }
    document = readJson(target);
  }
  if (!document || typeof document !== 'object' || !document.schemaVersion) {
    throw new HarnessRefusal('EVIDENCE_FREEZE_INVALID', 'Evidence freeze is not a supported JSON document.');
  }

  const checks = [];
  for (const spec of evidenceSpecs(document)) {
    const file = resolveArtifact(spec.file, repoRoot);
    const exists = fs.existsSync(file);
    const actual = exists ? sha256File(file) : null;
    checks.push({
      id: spec.id,
      role: spec.role,
      path: file,
      expectedSha256: spec.expected,
      actualSha256: actual,
      bytes: exists ? fs.statSync(file).size : null,
      exists,
      matches: exists && actual === spec.expected
    });
  }
  const failures = checks.filter((check) => !check.matches);
  if (failures.length) {
    throw new HarnessRefusal('EVIDENCE_HASH_MISMATCH', `Evidence verification failed for ${failures.length} artifact(s).`, {
      failures: failures.map((check) => ({ id: check.id, path: check.path, expectedSha256: check.expectedSha256, actualSha256: check.actualSha256, exists: check.exists }))
    });
  }
  return {
    schemaVersion: 'phase6b.evidence-verification.v1',
    ok: true,
    freezePath: freeze ? null : path.resolve(freezePath),
    freezeSha256: actualFreezeHash,
    checkedAt: new Date().toISOString(),
    checks,
    summary: { checked: checks.length, matched: checks.length }
  };
}

export function buildCandidateRegistry(evidence) {
  const byId = new Map(evidence.checks.map((check) => [check.id, check]));
  const p0 = byId.get('p0');
  const c5 = byId.get('c5');
  if (!p0 || !c5) throw new HarnessRefusal('CANDIDATE_EVIDENCE_MISSING', 'P0 or C5 is missing from the verified evidence.');
  return freezeDeep({
    schemaVersion: 'phase6b.candidate-registry.v1',
    registryId: 'phase6b-frozen-candidates-v1',
    immutable: true,
    candidates: {
      'P0-current': {
        id: 'P0-current', version: '1', path: p0.path, sha256: p0.expectedSha256,
        status: 'production-comparator', immutable: true
      },
      'C5-precision-filter': {
        id: 'C5-precision-filter', version: '1', path: c5.path, sha256: c5.expectedSha256,
        status: 'frozen-research-candidate', immutable: true,
        rule: 'P3 only-move recovery for non-quiet moves; retain Brilliant only when lossCp >= 200, gapCp >= 50, winAfter <= 0.85.'
      }
    },
    policy: 'Candidate hashes are frozen. A changed candidate needs a new ID and a new untouched test; no changes after evaluation starts.'
  });
}

export function snapshotCandidateHashes(registry) {
  return Object.fromEntries(Object.entries(registry.candidates).map(([id, item]) => [id, item.sha256]));
}

export function verifyCandidateArtifacts(registry, { repoRoot = REPO_ROOT } = {}) {
  const mismatches = [];
  for (const [id, candidate] of Object.entries(registry.candidates)) {
    const file = path.isAbsolute(candidate.path) ? candidate.path : path.resolve(repoRoot, candidate.path);
    if (!fs.existsSync(file)) {
      mismatches.push({ id, path: file, reason: 'missing', expectedSha256: candidate.sha256, actualSha256: null });
      continue;
    }
    const actualSha256 = sha256File(file);
    if (actualSha256 !== candidate.sha256) mismatches.push({ id, path: file, reason: 'hash-mismatch', expectedSha256: candidate.sha256, actualSha256 });
  }
  if (mismatches.length) throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISMATCH', 'A candidate artifact is missing or no longer matches its frozen hash.', { mismatches });
  return true;
}

export function registerCandidate({ registry, candidate, evaluationStarted = false }) {
  if (!candidate || typeof candidate.id !== 'string' || !/^[A-Za-z0-9._-]+$/.test(candidate.id)) {
    throw new HarnessRefusal('CANDIDATE_INVALID', 'Candidate needs a safe, non-empty id.');
  }
  if (typeof candidate.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(candidate.sha256)) {
    throw new HarnessRefusal('CANDIDATE_INVALID', 'Candidate needs a 64-character lowercase SHA-256.');
  }
  if (evaluationStarted) throw new HarnessRefusal('CANDIDATE_MUTATION_LOCKED', 'Candidates cannot be registered or changed after evaluation starts.');
  const existing = registry.candidates[candidate.id];
  if (existing) {
    if (existing.sha256 !== candidate.sha256) throw new HarnessRefusal('CANDIDATE_MUTATION', `Candidate ${candidate.id} is immutable; its hash changed.`);
    return registry;
  }
  if (candidate.id === 'P0-current' || candidate.id === 'C5-precision-filter') {
    throw new HarnessRefusal('CANDIDATE_MUTATION', `Frozen candidate ${candidate.id} cannot be replaced.`);
  }
  return freezeDeep({
    ...registry,
    candidates: { ...registry.candidates, [candidate.id]: { ...candidate, version: candidate.version || '1', immutable: true } }
  });
}

export function assertCandidateHashesUnchanged(registry, expectedHashes) {
  const current = snapshotCandidateHashes(registry);
  const changed = Object.entries(expectedHashes).filter(([id, hash]) => current[id] !== hash).map(([id, hash]) => ({ id, expected: hash, actual: current[id] || null }));
  if (changed.length) throw new HarnessRefusal('CANDIDATE_MUTATION', 'Frozen candidate hash changed.', { changed });
  return true;
}

function approvalMap(approvals) {
  return approvals?.approvals && typeof approvals.approvals === 'object' ? approvals.approvals : approvals || {};
}

export function approvalStatus(approvals, gates = GATE_NAMES) {
  const map = approvalMap(approvals);
  const missing = [];
  const invalid = [];
  for (const gate of gates) {
    const entry = map[gate];
    if (!entry || entry.approved !== true) {
      missing.push(gate);
      continue;
    }
    if (entry.expiresAt && (!Number.isFinite(Date.parse(entry.expiresAt)) || Date.parse(entry.expiresAt) <= Date.now())) invalid.push(gate);
    if (!entry.approver && !entry.owner) invalid.push(gate);
  }
  return { ok: missing.length === 0 && invalid.length === 0, missing, invalid };
}

export function readApprovals(file) {
  if (!file) return { approvals: {} };
  const target = path.resolve(file);
  if (!fs.existsSync(target)) throw new HarnessRefusal('APPROVAL_FILE_MISSING', `Approval file not found: ${target}`);
  return readJson(target);
}

export function createHarnessState({ approvals = { approvals: {} } } = {}) {
  return {
    schemaVersion: HARNESS_SCHEMA,
    dryRun: true,
    collectionStarted: false,
    collectionWouldStart: false,
    primarySealed: false,
    primarySeal: null,
    evaluationStarted: false,
    evaluationCompleted: false,
    evaluation: null,
    approvals: structuredClone(approvals)
  };
}

export function startCollection({ state, approvals = state.approvals, dryRun = true }) {
  if (dryRun !== true) throw new HarnessRefusal('COLLECTION_DISABLED', 'Collection is disabled; this harness is dry-run only.');
  const status = approvalStatus(approvals, ['G1', 'G2', 'G3']);
  if (!status.ok) throw new HarnessRefusal('APPROVAL_MISSING', 'Collection approval is missing or invalid; no collector was started.', status);
  state.collectionWouldStart = true;
  state.collectionStarted = false;
  return { started: false, dryRun: true, collectorLaunched: false, wouldStart: true, gates: ['G1', 'G2', 'G3'] };
}

export function sealPrimary({ state, datasetReport, approvals = state.approvals, splitSeed = null }) {
  const status = approvalStatus(approvals, ['G4']);
  if (!status.ok) throw new HarnessRefusal('APPROVAL_MISSING', 'Sealed-dataset approval (G4) is missing or invalid.', status);
  if (state.evaluationStarted) throw new HarnessRefusal('SEAL_LOCKED', 'Cannot reseal after evaluation begins.');
  if (!datasetReport || datasetReport.validation?.passed !== true) throw new HarnessRefusal('DATASET_NOT_VALID', 'Primary dataset must pass validation before sealing.');
  if (!datasetReport.dataset?.sha256) throw new HarnessRefusal('DATASET_HASH_MISSING', 'A validated dataset hash is required before sealing.');
  if (datasetReport.dataset?.synthetic !== true && (datasetReport.dataset?.phase6bEligible !== true || datasetReport.dataset?.compatibilityOnly === true)) {
    throw new HarnessRefusal('DATASET_NOT_ELIGIBLE', 'A historical or compatibility-only dataset cannot be sealed as a fresh primary test.');
  }
  const g4 = approvalMap(approvals).G4;
  if (g4?.datasetSha256 && g4.datasetSha256 !== datasetReport.dataset.sha256) {
    throw new HarnessRefusal('APPROVAL_SCOPE_MISMATCH', 'G4 approval is bound to a different dataset hash.', { expected: datasetReport.dataset.sha256, actual: g4.datasetSha256 });
  }
  if (state.primarySealed) {
    if (state.primarySeal.datasetSha256 !== datasetReport.dataset.sha256) throw new HarnessRefusal('SEAL_MISMATCH', 'A different dataset cannot be substituted after sealing.');
    return state.primarySeal;
  }
  const seed = splitSeed || datasetReport.split?.seed || null;
  if (!seed) throw new HarnessRefusal('SPLIT_SEED_MISSING', 'A split seed is required to seal the primary set.');
  state.primarySeal = {
    schemaVersion: 'phase6b.primary-seal.v1',
    sealedAt: new Date().toISOString(),
    testId: 'phase6b-primary',
    datasetSha256: datasetReport.dataset.sha256,
    splitSeed: seed,
    assignmentsSha256: datasetReport.split?.assignmentsSha256 || null,
    primaryGameCount: datasetReport.sample?.primaryGames || 0,
    status: 'sealed-dry-run',
    physicalSeal: false
  };
  state.primarySealed = true;
  return state.primarySeal;
}

export function beginEvaluation({
  state,
  registry,
  testId = 'phase6b-primary',
  testHash = null,
  candidateIds = CANDIDATE_IDS,
  verifyArtifacts = true
}) {
  if (!state.primarySealed) throw new HarnessRefusal('SEAL_REQUIRED', 'Primary test must be sealed before evaluation.');
  if (state.evaluationStarted) throw new HarnessRefusal('TEST_REUSE', 'Primary test has already been opened; a new candidate requires a new test.');
  if (testHash && state.primarySeal.datasetSha256 && testHash !== state.primarySeal.datasetSha256) {
    throw new HarnessRefusal('TEST_HASH_MISMATCH', 'Evaluation test hash does not match the sealed dataset hash.', { expected: state.primarySeal.datasetSha256, actual: testHash });
  }
  for (const id of candidateIds) if (!registry.candidates[id]) throw new HarnessRefusal('CANDIDATE_MISSING', `Candidate not registered: ${id}`);
  if (verifyArtifacts) verifyCandidateArtifacts(registry);
  const hashes = Object.fromEntries(candidateIds.map((id) => [id, registry.candidates[id].sha256]));
  state.evaluationStarted = true;
  state.evaluation = { testId, testHash, startedAt: new Date().toISOString(), candidateHashes: hashes, candidateIds: [...candidateIds] };
  return state.evaluation;
}

export function completeEvaluation({ state, result }) {
  if (!state.evaluationStarted) throw new HarnessRefusal('EVALUATION_NOT_STARTED', 'No evaluation is open.');
  if (state.evaluationCompleted) throw new HarnessRefusal('TEST_REUSE', 'Primary test has already been completed; it cannot be overwritten.');
  state.evaluationCompleted = true;
  state.evaluation.result = result;
  return true;
}

function gamePgn(game) {
  if (!game || typeof game.pgn !== 'string' || !game.pgn.trim()) throw new Error('missing-pgn');
  return game.pgn;
}

function replayGame(game) {
  const pgn = gamePgn(game);
  const replay = core.replayPgn(pgn);
  if (!Array.isArray(replay.records) || replay.records.length === 0) throw new Error('empty-pgn');
  // core.replayPgn intentionally returns a compact record without chess.js's
  // captured flag. P0 and C5 both use Boolean(captured) for criticality and
  // C5 uses move type for its non-quiet gate, so preserve that semantics here.
  return replay.records.map((record) => ({
    ...record,
    captured: Boolean(record.captured) || /x/i.test(String(record.san || ''))
  }));
}

function isHex64(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

function normalizeSan(san) {
  return String(san || '').replace(/[+#?!]+/g, '').trim();
}

export function moveTypeFor(record) {
  const san = String(record?.san || '');
  // Match the frozen Phase 6A evaluator's precedence: capture, check, castle,
  // promotion, quiet. PGN replay records may not carry chess.js's captured flag.
  if (record?.captured || /x/i.test(san)) return 'capture';
  if (/[+#]/.test(san)) return 'check';
  if (/^O-O/.test(san)) return 'castle';
  if (san.includes('=')) return 'promotion';
  return 'quiet';
}

function legalUci(fen, uci) {
  if (!uci || uci === '(none)') return false;
  try {
    const board = new Chess(fen);
    const move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length >= 5 ? { promotion: uci[4] } : {}) });
    return Boolean(move);
  } catch (_error) {
    return false;
  }
}

function materialLossThroughReply(record, after) {
  const reply = after?.bestMoveUci;
  if (typeof reply !== 'string' || reply.length < 4 || reply === '(none)') return 0;
  const before = core.materialBalanceCp(record.prevFen);
  if (before === null) return 0;
  try {
    const board = new Chess(record.fen);
    const move = board.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), ...(reply.length >= 5 ? { promotion: reply[4] } : {}) });
    if (!move) return 0;
    const afterBalance = core.materialBalanceCp(board.fen());
    if (afterBalance === null) return 0;
    const delta = (record.color === 'w' ? 1 : -1) * (afterBalance - before);
    return delta <= -100 ? -delta : 0;
  } catch (_error) {
    return 0;
  }
}

function featuresFor(record, before, after) {
  const beforeCp = core.normalizeScoreToWhite(before, record.prevFen);
  const afterCp = core.normalizeScoreToWhite(after, record.fen);
  const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
  let legalMoveCount = null;
  try { legalMoveCount = new Chess(record.prevFen).moves().length; } catch (_error) { /* invalid fen is reported separately */ }
  const needed = legalMoveCount === null ? 3 : Math.min(3, legalMoveCount);
  const playerBefore = record.color === 'w' ? beforeCp : -beforeCp;
  const gaps = alternatives
    .filter((item) => item && item.bestMoveUci && item.bestMoveUci !== before.bestMoveUci && Number.isFinite(item.rawCp))
    .map((item) => Math.max(0, playerBefore - (record.color === 'w' ? item.rawCp : -item.rawCp)));
  return {
    top: record.uci === before.bestMoveUci,
    lossCp: materialLossThroughReply(record, after),
    winAfter: core.expectedScore(afterCp, record.color),
    centipawnLoss: Math.min(1000, Math.max(0, playerBefore - (record.color === 'w' ? afterCp : -afterCp))),
    gapCp: gaps.length ? Math.min(...gaps) : null,
    completeAlternatives: alternatives.length >= needed && gaps.length >= Math.max(0, needed - 1),
    legalMoveCount
  };
}

function candidateType(candidateId, baseType, feature, moveType, implementations = null) {
  if (implementations && typeof implementations.classify === 'function') {
    return implementations.classify(candidateId, { baseType, features: feature, moveType });
  }
  if (candidateId === 'P0-current') return baseType;
  if (candidateId === 'C5-precision-filter') {
    if (baseType === 'brilliant') {
      return feature.lossCp >= 200 && feature.gapCp !== null && feature.gapCp >= 50 && feature.winAfter <= 0.85 ? 'brilliant' : 'best';
    }
    if (baseType === 'only-move') {
      return feature.top && feature.lossCp >= 200 && feature.winAfter >= 0.70
        && feature.legalMoveCount !== null && feature.legalMoveCount > 1
        && feature.completeAlternatives && moveType !== 'quiet' ? 'brilliant' : baseType;
    }
    return baseType;
  }
  throw new HarnessRefusal('CANDIDATE_UNKNOWN', `Unknown candidate: ${candidateId}`);
}

function summarizeLabels(labels) {
  const counts = {};
  for (const label of labels) counts[label] = (counts[label] || 0) + 1;
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const strict = ranked.length === 1 ? ranked[0][0] : null;
  const majority = ranked.length && ranked[0][1] >= 2 && (ranked[1]?.[1] ?? 0) < ranked[0][1] ? ranked[0][0] : null;
  return { counts, strict, majority, noMajority: majority === null };
}

export function extractGamePositions(game) {
  const records = replayGame(game);
  const allFen4 = records.map((record) => normalizedFen4(record.prevFen));
  const postOpeningFen4 = records.slice(20).map((record) => normalizedFen4(record.prevFen));
  return { allFen4, postOpeningFen4, records };
}

function fingerprintGame(game, records) {
  const sourcePlatform = game.sourcePlatform || 'unknown';
  const allFen4 = records.map((record) => normalizedFen4(record.prevFen));
  const postOpeningFen4 = records.slice(20).map((record) => normalizedFen4(record.prevFen));
  const playerDateKey = [game.whiteUsernameHash, game.blackUsernameHash].sort().join('|') + `|${game.gameDate}|${game.timeControl}|${game.result}`;
  return {
    pgnSha256: sha256Text(game.pgn),
    moveSequenceSha256: sha256Text(records.map((record) => record.uci).join(' ')),
    first20Uci: records.slice(0, 20).map((record) => record.uci).join(' '),
    identityKey: `${sourcePlatform}|${game.sourceGameId || ''}`,
    playerDateKey,
    sourceGameId: String(game.sourceGameId || ''),
    sourceUrl: String(game.sourceUrl || ''),
    allFen4,
    postOpeningFen4,
    allPositionMove: records.map((record) => `${normalizedFen4(record.prevFen)}|${record.uci}`),
    postOpeningPositionMove: records.slice(20).map((record) => `${normalizedFen4(record.prevFen)}|${record.uci}`)
  };
}

function unique(values) {
  return [...new Set(values)];
}

function validateObservationLabels(game, observations, records) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(observations) || observations.length !== 3) {
    errors.push({ code: 'OBSERVATION_COUNT', message: `Game ${game.gameId} must have exactly 3 Chessigma observations.` });
    return { errors, warnings, labelsByPly: new Map() };
  }
  const seenObservationIds = new Set();
  const seenReviewIds = new Set();
  const numbers = new Set();
  const labelsByPly = new Map();
  for (const [observationIndex, observation] of observations.entries()) {
    if (!observation || typeof observation !== 'object') {
      errors.push({ code: 'OBSERVATION_INVALID', message: `Game ${game.gameId} observation ${observationIndex + 1} is not an object.` });
      continue;
    }
    if (!Number.isInteger(observation.observationNumber) || observation.observationNumber < 1 || observation.observationNumber > 3) {
      errors.push({ code: 'OBSERVATION_NUMBER', message: `Game ${game.gameId} has an invalid observationNumber.` });
    } else if (numbers.has(observation.observationNumber)) {
      errors.push({ code: 'OBSERVATION_NUMBER', message: `Game ${game.gameId} repeats observationNumber ${observation.observationNumber}.` });
    } else numbers.add(observation.observationNumber);
    if (typeof observation.observationId !== 'string' || !observation.observationId) errors.push({ code: 'OBSERVATION_ID', message: `Game ${game.gameId} observation is missing observationId.` });
    else if (seenObservationIds.has(observation.observationId)) errors.push({ code: 'OBSERVATION_ID', message: `Game ${game.gameId} repeats observationId ${observation.observationId}.` });
    else seenObservationIds.add(observation.observationId);
    if (typeof observation.reviewId !== 'string' || !observation.reviewId) errors.push({ code: 'REVIEW_ID', message: `Game ${game.gameId} observation is missing reviewId.` });
    else if (seenReviewIds.has(observation.reviewId)) errors.push({ code: 'REVIEW_ID', message: `Game ${game.gameId} repeats reviewId ${observation.reviewId}.` });
    else seenReviewIds.add(observation.reviewId);
    if (!observation.reviewTimestamp || !Number.isFinite(Date.parse(observation.reviewTimestamp))) errors.push({ code: 'REVIEW_TIMESTAMP', message: `Game ${game.gameId} observation has an invalid reviewTimestamp.` });
    if (observation.labelSource !== 'chessigma') errors.push({ code: 'LABEL_SOURCE', message: `Game ${game.gameId} observation is not from Chessigma.` });
    if (!Array.isArray(observation.labels) || observation.labels.length !== records.length) {
      errors.push({ code: 'LABEL_COUNT', message: `Game ${game.gameId} observation ${observation.observationNumber || observationIndex + 1} must label every ply exactly once.` });
      continue;
    }
    const seenPlies = new Set();
    for (const label of observation.labels) {
      if (!label || typeof label !== 'object') {
        errors.push({ code: 'LABEL_INVALID', message: `Game ${game.gameId} has a non-object label.` });
        continue;
      }
      const forbidden = Object.keys(label).filter((key) => /occ|prediction|classifier|baseType|candidate/i.test(key));
      if (forbidden.length) errors.push({ code: 'OCC_LABEL_CONTAMINATION', message: `Game ${game.gameId} label contains classifier/prediction fields: ${forbidden.join(', ')}` });
      if (label.labelSource !== 'chessigma' || observation.labelSource !== 'chessigma') errors.push({ code: 'LABEL_SOURCE', message: `Game ${game.gameId} label or observation is not from Chessigma.` });
      if (!Number.isInteger(label.ply) || label.ply < 1 || label.ply > records.length) {
        errors.push({ code: 'LABEL_PLY', message: `Game ${game.gameId} label has an invalid ply.` });
        continue;
      }
      if (seenPlies.has(label.ply)) errors.push({ code: 'LABEL_DUPLICATE_PLY', message: `Game ${game.gameId} observation labels ply ${label.ply} twice.` });
      seenPlies.add(label.ply);
      const record = records[label.ply - 1];
      if (!LABELS.includes(label.chessigmaLabel)) errors.push({ code: 'CHESSIGMA_LABEL', message: `Game ${game.gameId} ply ${label.ply} has an unknown Chessigma label.` });
      if (!isHex64(label.rawLabelRecordSha256)) errors.push({ code: 'RAW_LABEL_HASH', message: `Game ${game.gameId} ply ${label.ply} lacks a raw label hash.` });
      if (label.uci !== record.uci) errors.push({ code: 'LABEL_UCI', message: `Game ${game.gameId} ply ${label.ply} UCI does not match PGN.` });
      if (normalizeSan(label.san) !== normalizeSan(record.san)) errors.push({ code: 'LABEL_SAN', message: `Game ${game.gameId} ply ${label.ply} SAN does not match PGN.` });
      if (label.fenBefore !== record.prevFen) errors.push({ code: 'LABEL_FEN_BEFORE', message: `Game ${game.gameId} ply ${label.ply} fenBefore does not match PGN.` });
      if (label.fenAfter !== record.fen) errors.push({ code: 'LABEL_FEN_AFTER', message: `Game ${game.gameId} ply ${label.ply} fenAfter does not match PGN.` });
      if (label.sideToMove !== record.prevFen.split(/\s+/)[1]) errors.push({ code: 'LABEL_SIDE', message: `Game ${game.gameId} ply ${label.ply} sideToMove does not match PGN.` });
      if (!labelsByPly.has(label.ply)) labelsByPly.set(label.ply, []);
      labelsByPly.get(label.ply).push(label.chessigmaLabel);
    }
  }
  for (let ply = 1; ply <= records.length; ply += 1) {
    if (!labelsByPly.has(ply) || labelsByPly.get(ply).length !== 3) {
      errors.push({ code: 'LABEL_MISSING', message: `Game ${game.gameId} ply ${ply} does not have three Chessigma labels.` });
    }
  }
  return { errors, warnings, labelsByPly };
}

function engineBasis(engine, records) {
  const keys = Object.keys(engine).filter((key) => /^\d+$/.test(key)).map(Number);
  if (keys.length !== records.length) return null;
  if (keys.includes(0)) {
    return keys.every((key) => key >= 0 && key < records.length) ? 0 : null;
  }
  return keys.every((key) => key >= 1 && key <= records.length) ? 1 : null;
}

function validateEngine({ gameId, engine, records, implementations = null }) {
  const errors = [];
  const warnings = [];
  if (!engine || typeof engine !== 'object' || Array.isArray(engine)) {
    return { errors: [{ code: 'ENGINE_MISSING', message: `Game ${gameId} has no engine evidence.` }], warnings, rows: [] };
  }
  const basis = engineBasis(engine, records);
  if (basis === null) {
    return { errors: [{ code: 'ENGINE_KEY_CONVENTION', message: `Game ${gameId} engine keys are mixed, ambiguous, or outside the exact ply range.` }], warnings, rows: [] };
  }
  const rows = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const plyLabel = String(index + 1);
    const entry = engine[String(index + basis)];
    if (!entry || typeof entry !== 'object') {
      errors.push({ code: 'ENGINE_PLY_MISSING', message: `Game ${gameId} ply ${plyLabel} has no engine evidence.` });
      continue;
    }
    const before = entry.before;
    const afterRaw = entry.after;
    if (!before || !Number.isFinite(Number(before.rawCp)) || typeof before.bestMoveUci !== 'string') {
      errors.push({ code: 'ENGINE_BEFORE_INVALID', message: `Game ${gameId} ply ${plyLabel} has invalid before evidence.` });
      continue;
    }
    if (!afterRaw || !Number.isFinite(Number(afterRaw.rawCp))) {
      errors.push({ code: 'ENGINE_AFTER_INVALID', message: `Game ${gameId} ply ${plyLabel} has invalid after evidence.` });
      continue;
    }
    const next = engine[String(index + basis + 1)];
    const after = {
      rawCp: Number(afterRaw.rawCp),
      bestMoveUci: typeof afterRaw.bestMoveUci === 'string' ? afterRaw.bestMoveUci : (next?.before?.bestMoveUci || null)
    };
    if (before.bestMoveUci !== '(none)' && !legalUci(record.prevFen, before.bestMoveUci)) warnings.push({ code: 'ENGINE_BEST_MOVE_ILLEGAL', message: `Game ${gameId} ply ${plyLabel} best move is not legal from the PGN position.` });
    if (!Array.isArray(before.alternatives)) warnings.push({ code: 'ENGINE_ALTERNATIVES_MISSING', message: `Game ${gameId} ply ${plyLabel} has no alternatives array.` });
    const alternatives = (Array.isArray(before.alternatives) ? before.alternatives : []).map((item) => ({
      rawCp: Number(item?.rawCp), bestMoveUci: item?.bestMoveUci
    })).filter((item) => Number.isFinite(item.rawCp) && typeof item.bestMoveUci === 'string');
    const normalizedBefore = { rawCp: Number(before.rawCp), bestMoveUci: before.bestMoveUci, alternatives };
    const feature = featuresFor(record, normalizedBefore, after);
    const base = core.classifyMove(record, index, records, normalizedBefore, after);
    const moveType = moveTypeFor(record);
    rows.push({
      index, ply: index + 1, record, moveType, feature, baseType: base.type,
      predictions: Object.fromEntries(CANDIDATE_IDS.map((id) => [id, candidateType(id, base.type, feature, moveType, implementations)]))
    });
  }
  return { errors, warnings, rows };
}

function ratingBandFor(rating) {
  const value = Number(rating);
  if (!Number.isFinite(value) || value <= 0) return 'unknown';
  if (value < 800) return '<800';
  if (value < 1200) return '800-1199';
  if (value < 1600) return '1200-1599';
  if (value < 2000) return '1600-1999';
  return '2000+';
}

function phaseForPosition(record, index) {
  if (index < 20) return 'opening';
  try {
    const board = new Chess(record.prevFen).board();
    const values = { n: 300, b: 300, r: 500, q: 900 };
    let nonPawn = 0;
    for (const rank of board) for (const piece of rank) if (piece && values[piece.type]) nonPawn += values[piece.type];
    return nonPawn <= 2600 ? 'endgame' : 'middlegame';
  } catch (_error) {
    return 'unknown';
  }
}

function consensusValue(values, fallback = null) {
  const usable = values.filter((value) => value !== null && value !== undefined && value !== 'unknown');
  if (!usable.length) return fallback;
  const counts = {};
  for (const value of usable) counts[value] = (counts[value] || 0) + 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];
}

function validateGame(game, setName, index, implementations = null) {
  const errors = [];
  const warnings = [];
  if (!game || typeof game !== 'object') return { errors: [{ code: 'GAME_INVALID', message: `Game ${setName}[${index}] is not an object.` }], warnings, game, setName, groups: [], rows: [] };
  const label = `${setName}[${index}]`;
  const gameId = game.gameId;
  if (typeof gameId !== 'string' || !gameId) errors.push({ code: 'GAME_ID', message: `${label} lacks gameId.` });
  for (const field of ['sourcePlatform', 'sourceGameId', 'sourceUrl', 'accessBasis', 'timeClass', 'timeControl', 'gameDate', 'result', 'termination', 'eco']) {
    if (typeof game[field] !== 'string' || !game[field]) errors.push({ code: 'PROVENANCE', message: `${label} lacks ${field}.` });
  }
  if (!isHex64(game.whiteUsernameHash) || !isHex64(game.blackUsernameHash)) errors.push({ code: 'PLAYER_HASH', message: `${label} player identifiers must be SHA-256 hashes.` });
  if (!Number.isFinite(Number(game.whiteRating)) || !Number.isFinite(Number(game.blackRating))) errors.push({ code: 'RATING', message: `${label} lacks numeric ratings.` });
  if (typeof game.rated !== 'boolean') errors.push({ code: 'RATED', message: `${label} lacks rated boolean.` });
  if (!['1-0', '0-1', '1/2-1/2'].includes(game.result)) errors.push({ code: 'RESULT', message: `${label} has an unsupported result.` });
  if (!['bullet', 'blitz', 'rapid', 'classical'].includes(game.timeClass)) errors.push({ code: 'TIME_CLASS', message: `${label} has an unsupported timeClass.` });
  if (!/^[A-E][0-9]{2}$/.test(String(game.eco || ''))) errors.push({ code: 'ECO', message: `${label} has an invalid ECO code.` });
  if (!Number.isFinite(Date.parse(game.gameDate))) errors.push({ code: 'GAME_DATE', message: `${label} has an invalid gameDate.` });
  let records;
  try { records = replayGame(game); } catch (error) {
    errors.push({ code: 'PGN_INVALID', message: `${label} PGN cannot be replayed: ${error.message}` });
    return { errors, warnings, game, setName, groups: [], rows: [] };
  }
  const observations = validateObservationLabels(game, game.observations, records);
  errors.push(...observations.errors);
  warnings.push(...observations.warnings);
  const observationRows = [];
  const observationList = Array.isArray(game.observations) ? game.observations : [];
  for (let observationIndex = 0; observationIndex < observationList.length; observationIndex += 1) {
    const observation = observationList[observationIndex];
    const engine = validateEngine({
      gameId: `${gameId || label}#observation-${observationIndex + 1}`,
      engine: observation?.engine || game.engine,
      records,
      implementations
    });
    errors.push(...engine.errors);
    warnings.push(...engine.warnings);
    if (!Array.isArray(observation?.labels)) continue;
    for (const row of engine.rows) {
      const labelRecord = observation.labels.find((item) => item?.ply === row.ply);
      if (labelRecord) observationRows.push({ observationIndex, label: labelRecord, row });
    }
  }
  const groups = [];
  for (let index2 = 0; index2 < records.length; index2 += 1) {
    const members = observationRows.filter((item) => item.row.index === index2).sort((a, b) => a.observationIndex - b.observationIndex);
    const labels = members.map((item) => item.label.chessigmaLabel);
    if (members.length !== 3) continue;
    const summary = summarizeLabels(labels);
    const predictions = {};
    const observationPredictions = {};
    for (const candidateId of CANDIDATE_IDS) {
      const values = members.map((item) => item.row.predictions[candidateId]);
      observationPredictions[candidateId] = values;
      predictions[candidateId] = values.filter((value) => value === 'brilliant').length >= 2 ? 'brilliant' : 'not-brilliant';
    }
    const moveType = members[0].row.moveType;
    const phase = consensusValue(members.map((item) => item.label.phase), phaseForPosition(records[index2], index2));
    const moverRating = records[index2].color === 'w' ? Number(game.whiteRating) : Number(game.blackRating);
    const outcome = game.result === '1-0' ? 'white' : game.result === '0-1' ? 'black' : 'draw';
    groups.push({
      gameId, setName, ply: index2 + 1, color: records[index2].color, uci: records[index2].uci,
      fen4: normalizedFen4(records[index2].prevFen), moveType, phase,
      rating: moverRating, ratingBand: ratingBandFor(moverRating), timeClass: game.timeClass, eco: game.eco,
      ecoFamily: String(game.eco || '')[0] || 'unknown', outcome,
      gamePlyCount: records.length,
      labels, ...summary, predictions, observationPredictions
    });
  }
  return { errors, warnings, game, setName, records, fingerprint: fingerprintGame(game, records), groups, rows: observationRows.map((item) => item.row) };
}

function normalizeSet(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.games)) return value.games;
  return [];
}

function buildPhaseIndex(raw, synthetic = false) {
  if (!raw || typeof raw !== 'object') return { provided: false, source: null, sets: {} };
  const fields = ['pgnSha256', 'moveSequenceSha256', 'first20Uci', 'identityKeys', 'sourceGameIds', 'sourceUrls', 'allFen4', 'postOpeningFen4'];
  const sets = {};
  for (const field of fields) sets[field] = new Set(Array.isArray(raw[field]) ? raw[field] : []);
  const hasData = Object.values(sets).some((set) => set.size > 0);
  return { provided: raw.provided === true || hasData || synthetic, synthetic: raw.synthetic === true || synthetic, source: raw.source || null, sets };
}

function overlapFraction(values, indexSet) {
  if (!values.length || !indexSet || indexSet.size === 0) return 0;
  return values.filter((value) => indexSet.has(value)).length / values.length;
}

function pct(value) {
  return Number.isFinite(value) ? Number((value * 100).toFixed(4)) : null;
}

function datasetEligibility(dataset) {
  const source = dataset?.source || {};
  return {
    phase6bEligible: dataset?.phase6bEligible === true,
    scientificUse: dataset?.scientificUse === true,
    fresh: source.fresh === true,
    compatibilityOnly: source.compatibilityOnly === true,
    sourceCollected: source.collected === true
  };
}

export function validateDiversity(games, requirements) {
  const checks = [];
  const failures = [];
  if (!games.length) return { passed: false, checks, failures: [{ id: 'primary-empty', actual: 0, expected: '>0' }] };
  const ratingSides = [];
  for (const game of games) { ratingSides.push(Number(game.whiteRating), Number(game.blackRating)); }
  const bandFor = (rating) => {
    if (rating < 800) return '<800';
    if (rating < 1200) return '800-1199';
    if (rating < 1600) return '1200-1599';
    if (rating < 2000) return '1600-1999';
    return '2000+';
  };
  const ratingCounts = {};
  for (const rating of ratingSides) ratingCounts[bandFor(rating)] = (ratingCounts[bandFor(rating)] || 0) + 1;
  for (const band of requirements.ratingBands) {
    const fraction = (ratingCounts[band.label] || 0) / ratingSides.length;
    const ok = fraction >= band.min && (band.max === null || fraction <= band.max);
    const check = { id: `rating:${band.label}`, actual: Number(fraction.toFixed(4)), expected: { min: band.min, max: band.max }, unit: 'player-sides', passed: ok };
    checks.push(check);
    if (!ok) failures.push(check);
  }
  const timeCounts = {};
  for (const game of games) timeCounts[game.timeClass] = (timeCounts[game.timeClass] || 0) + 1;
  for (const [timeClass, minimum] of Object.entries(requirements.timeClassMinimums)) {
    const fraction = (timeCounts[timeClass] || 0) / games.length;
    const ok = fraction >= minimum;
    const check = { id: `time:${timeClass}`, actual: Number(fraction.toFixed(4)), expected: { min: minimum }, unit: 'games', passed: ok };
    checks.push(check); if (!ok) failures.push(check);
  }
  for (const [timeClass, count] of Object.entries(timeCounts)) {
    const fraction = count / games.length;
    const ok = fraction <= requirements.maxTimeClass;
    const check = { id: `time:max:${timeClass}`, actual: Number(fraction.toFixed(4)), expected: { max: requirements.maxTimeClass }, passed: ok };
    checks.push(check); if (!ok) failures.push(check);
  }
  let whiteSides = 0;
  let blackSides = 0;
  for (const game of games) {
    if (isHex64(game.whiteUsernameHash)) whiteSides += 1;
    if (isHex64(game.blackUsernameHash)) blackSides += 1;
  }
  const measuredSides = whiteSides + blackSides;
  const colorChecks = [
    ['white', measuredSides ? whiteSides / measuredSides : null],
    ['black', measuredSides ? blackSides / measuredSides : null]
  ];
  for (const [color, fraction] of colorChecks) {
    const ok = fraction !== null && fraction >= requirements.colorMin && fraction <= requirements.colorMax;
    const check = { id: `color:${color}`, actual: fraction, expected: { min: requirements.colorMin, max: requirements.colorMax }, passed: ok };
    checks.push(check); if (!ok) failures.push(check);
  }
  const outcomes = { white: 0, black: 0, draw: 0 };
  for (const game of games) {
    if (game.result === '1-0') outcomes.white += 1;
    else if (game.result === '0-1') outcomes.black += 1;
    else outcomes.draw += 1;
  }
  for (const [outcome, count] of Object.entries(outcomes)) {
    const fraction = count / games.length;
    const ok = fraction >= requirements.outcomeMin && fraction <= requirements.outcomeMax;
    const check = { id: `outcome:${outcome}`, actual: Number(fraction.toFixed(4)), expected: { min: requirements.outcomeMin, max: requirements.outcomeMax }, passed: ok };
    checks.push(check); if (!ok) failures.push(check);
  }
  const ecoCounts = {};
  for (const game of games) ecoCounts[game.eco] = (ecoCounts[game.eco] || 0) + 1;
  for (const [eco, count] of Object.entries(ecoCounts)) {
    const fraction = count / games.length;
    const ok = fraction <= requirements.ecoMaxCode;
    const check = { id: `eco:code:${eco}`, actual: Number(fraction.toFixed(4)), expected: { max: requirements.ecoMaxCode }, passed: ok };
    checks.push(check); if (!ok) failures.push(check);
  }
  const distinctEco = Object.keys(ecoCounts).length;
  const ecoDistinct = { id: 'eco:distinct', actual: distinctEco, expected: { min: requirements.ecoMinDistinct }, passed: distinctEco >= requirements.ecoMinDistinct };
  checks.push(ecoDistinct); if (!ecoDistinct.passed) failures.push(ecoDistinct);
  const familyCounts = {};
  for (const [eco, count] of Object.entries(ecoCounts)) {
    const family = String(eco)[0];
    familyCounts[family] = (familyCounts[family] || 0) + count;
  }
  const familyFailure = Object.entries(familyCounts).filter(([, count]) => count / games.length > requirements.ecoFamilyMax);
  // The approved first-letter family cap is infeasible on the five-family A-E ECO scheme.
  checks.push({
    id: 'eco:family-cap', actual: Object.fromEntries(Object.entries(familyCounts).map(([key, count]) => [key, Number((count / games.length).toFixed(4))])),
    expected: { max: requirements.ecoFamilyMax }, passed: null, blocked: true,
    reason: 'ECO first-letter families are A-E only; five families cannot all be <=12%. Reported, not enforced as a hard gate.'
  });
  if (familyFailure.length && requirements.ecoFamilyMax < 0.20) {
    // Do not fail on the infeasible cap; the code/family distribution is reported.
  }
  const playerCounts = {};
  const pairCounts = {};
  for (const game of games) {
    playerCounts[game.whiteUsernameHash] = (playerCounts[game.whiteUsernameHash] || 0) + 1;
    playerCounts[game.blackUsernameHash] = (playerCounts[game.blackUsernameHash] || 0) + 1;
    const pair = [game.whiteUsernameHash, game.blackUsernameHash].sort().join('|');
    pairCounts[pair] = (pairCounts[pair] || 0) + 1;
  }
  const maxPlayerCount = Math.max(...Object.values(playerCounts));
  const playerFraction = maxPlayerCount / games.length;
  const playerMax = { id: 'player:max-fraction', actual: Number(playerFraction.toFixed(4)), expected: { max: requirements.playerMaxFraction }, passed: playerFraction <= requirements.playerMaxFraction };
  checks.push(playerMax); if (!playerMax.passed) failures.push(playerMax);
  const distinctPlayers = Object.keys(playerCounts).length;
  const playerDistinct = { id: 'player:distinct', actual: distinctPlayers, expected: { min: requirements.minDistinctPlayers }, passed: distinctPlayers >= requirements.minDistinctPlayers };
  checks.push(playerDistinct); if (!playerDistinct.passed) failures.push(playerDistinct);
  const maxPairCount = Math.max(...Object.values(pairCounts));
  const pairFraction = maxPairCount / games.length;
  const pairMax = { id: 'player:max-pair-fraction', actual: Number(pairFraction.toFixed(4)), expected: { max: requirements.maxPlayerPair }, passed: pairFraction <= requirements.maxPlayerPair };
  checks.push(pairMax); if (!pairMax.passed) failures.push(pairMax);
  const sourceCounts = {};
  const monthCounts = {};
  for (const game of games) {
    sourceCounts[game.sourcePlatform] = (sourceCounts[game.sourcePlatform] || 0) + 1;
    const month = String(game.gameDate).slice(0, 7);
    monthCounts[month] = (monthCounts[month] || 0) + 1;
  }
  if (Object.keys(sourceCounts).length > 1) {
    for (const [source, count] of Object.entries(sourceCounts)) {
      const fraction = count / games.length;
      const check = { id: `source:${source}`, actual: Number(fraction.toFixed(4)), expected: { max: requirements.sourceMaxFraction }, passed: fraction <= requirements.sourceMaxFraction };
      checks.push(check); if (!check.passed) failures.push(check);
    }
  }
  for (const [month, count] of Object.entries(monthCounts)) {
    const fraction = count / games.length;
    const check = { id: `month:${month}`, actual: Number(fraction.toFixed(4)), expected: { max: requirements.monthMax }, passed: fraction <= requirements.monthMax };
    checks.push(check); if (!check.passed) failures.push(check);
  }
  return { passed: failures.length === 0, checks, failures };
}

export function validateDataset({ dataset, datasetPath = null, phase6aIndex = null, requirements = DEFAULT_REQUIREMENTS, implementations = null, candidateIdentity = null, allowCompatibility = false } = {}) {
  if (!dataset || typeof dataset !== 'object') throw new HarnessRefusal('DATASET_INVALID', 'Dataset must be an object.');
  if (dataset.schemaVersion !== 'phase6b.dataset.v1') throw new HarnessRefusal('DATASET_INVALID', 'Dataset schemaVersion must be phase6b.dataset.v1.');
  const eligibility = datasetEligibility(dataset);
  const sets = {};
  for (const setName of SET_NAMES) sets[setName] = normalizeSet(dataset.sets?.[setName] ?? dataset[setName]);
  const gameResults = [];
  for (const setName of SET_NAMES) {
    for (const [index, game] of sets[setName].entries()) gameResults.push(validateGame(game, setName, index, implementations));
  }
  const errors = [];
  const warnings = [];
  for (const result of gameResults) { errors.push(...result.errors); warnings.push(...result.warnings); }
  if (dataset.synthetic !== true && !allowCompatibility) {
    if (!eligibility.phase6bEligible) errors.push({ code: 'DATASET_NOT_ELIGIBLE', message: 'A non-synthetic dataset must declare phase6bEligible:true.' });
    if (!eligibility.scientificUse) errors.push({ code: 'DATASET_NOT_ELIGIBLE', message: 'A non-synthetic dataset must declare scientificUse:true.' });
    if (!eligibility.fresh) errors.push({ code: 'DATASET_NOT_ELIGIBLE', message: 'A non-synthetic dataset must come from a fresh source.' });
    if (eligibility.compatibilityOnly) errors.push({ code: 'DATASET_NOT_ELIGIBLE', message: 'A compatibility-only dataset is not fresh Phase 6B evidence.' });
  }
  if (requirements.requireNonEmptySets) {
    for (const setName of SET_NAMES) {
      if (sets[setName].length === 0) errors.push({ code: 'SET_EMPTY', message: `Set ${setName} must be present and non-empty.` });
    }
  }
  const exactSetChecks = [];
  for (const [setName, expected] of Object.entries(requirements.exactSetSizes || {})) {
    const actual = sets[setName].length;
    const check = { id: `exact:${setName}`, actual, expected, passed: actual === expected };
    exactSetChecks.push(check);
    if (!check.passed) errors.push({ code: 'SET_SIZE_EXACT', message: `Set ${setName} must contain exactly ${expected} games; found ${actual}.`, check });
  }
  const index = buildPhaseIndex(phase6aIndex || dataset.phase6aIndex, dataset.synthetic === true);
  if (requirements.requirePhase6aIndex && !index.provided) errors.push({ code: 'PHASE6A_INDEX_REQUIRED', message: 'A Phase 6A position index is required for overlap and duplicate checks.' });
  if (requirements.requirePhase6aIndex && index.provided && !dataset.synthetic && !Object.values(index.sets).some((set) => set.size > 0)) errors.push({ code: 'PHASE6A_INDEX_EMPTY', message: 'A real Phase 6A index cannot be empty.' });

  const seen = new Map();
  const dedupChecks = [];
  const addDuplicate = (type, key, current, previous) => {
    errors.push({ code: 'DUPLICATE_GAME', message: `Duplicate ${type} between ${previous.setName}/${previous.game.gameId} and ${current.setName}/${current.game.gameId}.`, key });
  };
  for (const result of gameResults) {
    if (!result.fingerprint) continue;
    const fp = result.fingerprint;
    const keys = [
      ['game-id', String(result.game.gameId || ''), null],
      ['pgn', fp.pgnSha256, index.sets.pgnSha256],
      ['move-sequence', fp.moveSequenceSha256, index.sets.moveSequenceSha256],
      ['first-20-plies', fp.first20Uci, index.sets.first20Uci],
      ['source-game-id', fp.sourceGameId, index.sets.sourceGameIds],
      ['source-url', fp.sourceUrl, index.sets.sourceUrls],
      ['player-date', fp.playerDateKey, null],
      ['identity', fp.identityKey, index.sets.identityKeys]
    ];
    for (const [type, key, phaseSet] of keys) {
      if (!key) continue;
      if (phaseSet && phaseSet.has(key)) {
        errors.push({ code: 'PHASE6A_DUPLICATE', message: `Game ${result.setName}/${result.game.gameId} duplicates Phase 6A ${type}.`, key });
      }
      const previous = seen.get(`${type}|${key}`);
      if (previous) addDuplicate(type, key, result, previous);
      else seen.set(`${type}|${key}`, result);
    }
  }
  const primaryResults = gameResults.filter((result) => result.setName === 'primary');
  const primaryGroups = primaryResults.flatMap((result) => result.groups);
  const primaryGames = primaryResults.length;
  const primaryObservations = primaryGroups.reduce((sum, group) => sum + group.labels.length, 0);
  const majorityPositives = primaryGroups.filter((group) => group.majority === 'brilliant').length;
  const strictPositives = primaryGroups.filter((group) => group.strict === 'brilliant').length;
  const noMajority = primaryGroups.filter((group) => group.noMajority).length;
  const sampleChecks = [
    { id: 'games', actual: primaryGames, expected: { min: requirements.minimumGames }, passed: primaryGames >= requirements.minimumGames },
    { id: 'games-max', actual: primaryGames, expected: { max: requirements.maximumPrimaryGames }, passed: primaryGames <= requirements.maximumPrimaryGames },
    { id: 'observations', actual: primaryObservations, expected: { min: requirements.minimumObservations }, passed: primaryObservations >= requirements.minimumObservations },
    { id: 'majority-positives', actual: majorityPositives, expected: { min: requirements.minimumMajorityPositives }, passed: majorityPositives >= requirements.minimumMajorityPositives },
    { id: 'strict-positives', actual: strictPositives, expected: { min: requirements.minimumStrictPositives }, passed: strictPositives >= requirements.minimumStrictPositives }
  ];
  for (const check of sampleChecks) if (!check.passed) errors.push({ code: 'SAMPLE_REQUIREMENT', message: `Sample requirement ${check.id} failed.`, check });
  const diversity = validateDiversity(primaryResults.map((result) => result.game), requirements);
  for (const failure of diversity.failures) errors.push({ code: 'DIVERSITY_REQUIREMENT', message: `Diversity requirement ${failure.id} failed.`, check: failure });

  const overlap = { phase6aIndexProvided: index.provided, games: [], primary: { games: 0, postOpeningAtMost30: 0, postOpeningAtMost30Fraction: null, failures: [] } };
  for (const result of gameResults) {
    if (!result.fingerprint) continue;
    const fp = result.fingerprint;
    const allPositions = unique(fp.allFen4);
    const postPositions = unique(fp.postOpeningFen4);
    const all = overlapFraction(allPositions, index.sets.allFen4);
    const post = overlapFraction(postPositions, index.sets.postOpeningFen4);
    const row = {
      setName: result.setName, gameId: result.game.gameId,
      allPositionOverlap: Number(all.toFixed(4)), postOpeningOverlap: Number(post.toFixed(4)),
      allPositions: fp.allFen4.length, uniqueAllPositions: allPositions.length,
      postOpeningPositions: fp.postOpeningFen4.length, uniquePostOpeningPositions: postPositions.length
    };
    overlap.games.push(row);
    if (result.setName === 'primary') {
      overlap.primary.games += 1;
      if (post <= 0.30) overlap.primary.postOpeningAtMost30 += 1;
      if (post > 0.50) { overlap.primary.failures.push({ gameId: result.game.gameId, reason: 'post-opening-overlap>50%', postOpeningOverlap: row.postOpeningOverlap }); errors.push({ code: 'OVERLAP_POST_OPENING', message: `Primary game ${result.game.gameId} has post-opening overlap above 50%.` }); }
      if (all > 0.80) { overlap.primary.failures.push({ gameId: result.game.gameId, reason: 'all-position-overlap>80%', allPositionOverlap: row.allPositionOverlap }); errors.push({ code: 'OVERLAP_ALL_POSITION', message: `Primary game ${result.game.gameId} has all-position overlap above 80%.` }); }
    }
  }
  overlap.primary.postOpeningAtMost30Fraction = overlap.primary.games ? Number((overlap.primary.postOpeningAtMost30 / overlap.primary.games).toFixed(4)) : null;
  if (index.provided && overlap.primary.games && overlap.primary.postOpeningAtMost30Fraction < 0.80) errors.push({ code: 'OVERLAP_FRESHNESS', message: 'Fewer than 80% of primary games meet the post-opening overlap target.' });

  const splitSeed = dataset.splitSeed || dataset.split?.seed || null;
  if (!splitSeed) errors.push({ code: 'SPLIT_SEED_MISSING', message: 'Dataset must record a split seed.' });
  const assignments = gameResults.map((result) => ({ gameId: result.game.gameId, setName: result.setName, sourceGameId: result.game.sourceGameId })).sort((a, b) => a.gameId.localeCompare(b.gameId));
  const assignmentsSha256 = sha256Value(assignments);
  const postKeysBySet = Object.fromEntries(SET_NAMES.map((setName) => [
    setName,
    new Set(gameResults.filter((result) => result.setName === setName).flatMap((result) => unique(result.fingerprint?.postOpeningPositionMove || [])))
  ]));
  const splitLeakage = [];
  for (let left = 0; left < SET_NAMES.length; left += 1) {
    for (let right = left + 1; right < SET_NAMES.length; right += 1) {
      const leftSet = SET_NAMES[left];
      const rightSet = SET_NAMES[right];
      const shared = [...postKeysBySet[leftSet]].filter((key) => postKeysBySet[rightSet].has(key));
      if (shared.length) {
        splitLeakage.push({ leftSet, rightSet, sharedPostOpeningPositions: shared.length });
        errors.push({ code: 'SPLIT_POSITION_LEAKAGE', message: `Sets ${leftSet} and ${rightSet} share post-opening position-move evidence.` });
      }
    }
  }
  const duplicatePositions = new Map();
  for (const result of gameResults) {
    for (const key of unique(result.fingerprint?.allFen4 || [])) {
      if (!duplicatePositions.has(key)) duplicatePositions.set(key, new Set());
      duplicatePositions.get(key).add(result.game.gameId);
    }
  }
  const positionClusters = [...duplicatePositions.values()].filter((set) => set.size > 1).map((set) => set.size);
  const repeatedPositionKeys = positionClusters.length;

  const datasetSha256 = datasetPath ? sha256File(datasetPath) : sha256Value(dataset);
  const phase6aIndexSha256 = index.provided ? sha256Value(phase6aIndex || dataset.phase6aIndex) : null;
  const setHashes = Object.fromEntries(Object.entries(sets).map(([name, games]) => [name, sha256Value(games)]));
  const report = {
    schemaVersion: VALIDATION_SCHEMA,
    harnessVersion: HARNESS_VERSION,
    datasetPath: datasetPath ? path.resolve(datasetPath) : null,
    dataset: {
      schemaVersion: dataset.schemaVersion,
      datasetId: dataset.datasetId || null,
      sha256: datasetSha256,
      synthetic: dataset.synthetic === true,
      source: dataset.source || null,
      phase6bEligible: eligibility.phase6bEligible,
      scientificUse: eligibility.scientificUse,
      compatibilityOnly: eligibility.compatibilityOnly,
      eligibility,
      compatibilityValidationAllowed: allowCompatibility
    },
    validation: {
      passed: errors.length === 0,
      errorCount: errors.length,
      warningCount: warnings.length,
      errors,
      warnings
    },
    sets: Object.fromEntries(Object.entries(sets).map(([name, games]) => [name, { games: games.length, sha256: setHashes[name] }])),
    sample: { primaryGames, primaryObservations, primaryGroups: primaryGroups.length, majorityPositives, strictPositives, noMajority, checks: sampleChecks, exactSetChecks },
    diversity,
    deduplication: {
      checkedAgainstPhase6a: index.provided,
      duplicateCount: errors.filter((error) => ['DUPLICATE_GAME', 'PHASE6A_DUPLICATE'].includes(error.code)).length,
      repeatedPositionKeys,
      positionClusters: { count: positionClusters.length, sizes: positionClusters.sort((a, b) => b - a) }
    },
    overlap,
    split: {
      seed: splitSeed,
      assignmentsSha256,
      inputHashes: { dataset: datasetSha256, phase6aIndex: phase6aIndexSha256 },
      assignments,
      distinctSetGameCount: gameResults.length,
      splitPositionLeakage: splitLeakage
    },
    candidateIdentity: candidateIdentity || null,
    requirements
  };
  return { report, gameResults, primaryGroups, errors };
}

export function wilsonInterval(successes, total, z = 1.959963984540054) {
  if (!Number.isInteger(Number(total)) || Number(total) < 0) throw new HarnessRefusal('WILSON_INPUT_INVALID', 'Wilson total must be a non-negative integer.');
  if (!Number.isInteger(Number(successes)) || Number(successes) < 0 || Number(successes) > Number(total)) {
    throw new HarnessRefusal('WILSON_INPUT_INVALID', 'Wilson successes must be an integer between zero and total.');
  }
  if (Number(total) === 0) return null;
  const n = Number(total);
  const p = Number(successes) / n;
  const denominator = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denominator;
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n)) / denominator;
  return { low: Math.max(0, center - half), high: Math.min(1, center + half), z };
}

export function confusionMatrix(rows, labelMode, candidateId) {
  let tp = 0, fp = 0, fn = 0, tn = 0, excluded = 0, excludedPrediction = 0;
  for (const group of rows) {
    const label = group[labelMode];
    if (label === null || label === undefined) { excluded += 1; continue; }
    const prediction = group.predictions?.[candidateId];
    if (prediction === null || prediction === undefined) { excludedPrediction += 1; continue; }
    const truth = label === 'brilliant';
    const predicted = prediction === 'brilliant';
    if (truth && predicted) tp += 1;
    else if (!truth && predicted) fp += 1;
    else if (truth && !predicted) fn += 1;
    else tn += 1;
  }
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  const specificity = tn + fp ? tn / (tn + fp) : null;
  const accuracy = tp + tn + fp + fn ? (tp + tn) / (tp + tn + fp + fn) : null;
  const f1Denominator = 2 * tp + fp + fn;
  const f1 = f1Denominator > 0 ? (2 * tp) / f1Denominator : null;
  return {
    tp, fp, fn, tn, excluded, excludedPrediction, precision, recall, specificity, accuracy, f1,
    denominator: tp + fp + fn + tn,
    prevalence: tp + fn ? (tp + fn) / (tp + fp + fn + tn) : null,
    intervals95: {
      precision: wilsonInterval(tp, tp + fp),
      recall: wilsonInterval(tp, tp + fn),
      specificity: wilsonInterval(tn, tn + fp),
      accuracy: wilsonInterval(tp + tn, tp + tn + fp + fn),
      prevalence: wilsonInterval(tp + fn, tp + tn + fp + fn)
    }
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bootstrapDifference(rows, labelMode, iterations = 1000, seed = 0x51ed) {
  const byGame = new Map();
  for (const group of rows) {
    if (!byGame.has(group.gameId)) byGame.set(group.gameId, []);
    byGame.get(group.gameId).push(group);
  }
  const gameIds = [...byGame.keys()];
  const random = mulberry32(seed);
  const differences = [];
  let undefinedIterations = 0;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const sample = [];
    for (let index = 0; index < gameIds.length; index += 1) sample.push(...byGame.get(gameIds[Math.floor(random() * gameIds.length)]));
    const p0 = confusionMatrix(sample, labelMode, 'P0-current').f1;
    const c5 = confusionMatrix(sample, labelMode, 'C5-precision-filter').f1;
    if (p0 === null || c5 === null) undefinedIterations += 1;
    else differences.push(c5 - p0);
  }
  differences.sort((a, b) => a - b);
  const at = (fraction) => differences.length ? differences[Math.min(differences.length - 1, Math.max(0, Math.floor(fraction * differences.length)))] : null;
  return {
    iterations,
    definedIterations: differences.length,
    undefinedIterations,
    seed,
    low: at(0.025),
    high: at(0.975),
    mean: differences.length ? differences.reduce((sum, value) => sum + value, 0) / differences.length : null
  };
}

export function positionClusterBootstrapDifference(rows, labelMode, iterations = 1000, seed = 0x51ed) {
  const byPosition = new Map();
  for (const group of rows) {
    const key = group.fen4 || `unknown|${group.gameId}|${group.ply}`;
    if (!byPosition.has(key)) byPosition.set(key, []);
    byPosition.get(key).push(group);
  }
  const clusters = [...byPosition.values()];
  if (clusters.length < 2) return { iterations, seed, clusters: clusters.length, low: null, high: null, mean: null };
  const random = mulberry32(seed);
  const differences = [];
  let undefinedIterations = 0;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const sample = [];
    for (let index = 0; index < clusters.length; index += 1) sample.push(...clusters[Math.floor(random() * clusters.length)]);
    const p0 = confusionMatrix(sample, labelMode, 'P0-current').f1;
    const c5 = confusionMatrix(sample, labelMode, 'C5-precision-filter').f1;
    if (p0 === null || c5 === null) undefinedIterations += 1;
    else differences.push(c5 - p0);
  }
  differences.sort((a, b) => a - b);
  const at = (fraction) => differences.length ? differences[Math.min(differences.length - 1, Math.max(0, Math.floor(fraction * differences.length)))] : null;
  return {
    iterations,
    definedIterations: differences.length,
    undefinedIterations,
    seed,
    clusters: clusters.length,
    low: at(0.025),
    high: at(0.975),
    mean: differences.length ? differences.reduce((sum, value) => sum + value, 0) / differences.length : null
  };
}

export function allObservationDiagnostics(rows, candidateId) {
  const observations = [];
  let missingPredictions = 0;
  for (const group of rows) {
    for (let index = 0; index < (group.labels || []).length; index += 1) {
      const label = group.labels[index];
      const values = group.observationPredictions?.[candidateId];
      const prediction = Array.isArray(values) ? values[index] : null;
      if (prediction === null || prediction === undefined) missingPredictions += 1;
      observations.push({
        gameId: group.gameId, ply: group.ply, observationIndex: index + 1,
        label, majority: label, predictions: { [candidateId]: prediction }
      });
    }
  }
  return {
    rows: observations.length,
    groups: rows.length,
    independent: false,
    missingPredictions,
    ...confusionMatrix(observations, 'majority', candidateId)
  };
}

export function segmentAnalyses(rows, candidateId) {
  const dimensions = {
    rating: (group) => group.ratingBand || 'unknown',
    timeClass: (group) => group.timeClass || 'unknown',
    color: (group) => group.color || 'unknown',
    outcome: (group) => group.outcome || 'unknown',
    ecoCode: (group) => group.eco || 'unknown',
    ecoFamily: (group) => group.ecoFamily || 'unknown',
    phase: (group) => group.phase || 'unknown',
    moveType: (group) => group.moveType || 'unknown'
  };
  const output = {};
  for (const [dimension, getter] of Object.entries(dimensions)) {
    const buckets = new Map();
    for (const group of rows) {
      const key = String(getter(group));
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(group);
    }
    output[dimension] = [...buckets.entries()]
      .map(([label, members]) => ({ label, groups: members.length, ...confusionMatrix(members, 'majority', candidateId) }))
      .sort((a, b) => b.groups - a.groups || a.label.localeCompare(b.label));
  }
  return output;
}

export function evaluateFrozenCandidates({
  validation,
  registry,
  state,
  candidateIds = CANDIDATE_IDS,
  iterations = 1000,
  b1Reference = null,
  allowSyntheticEvaluation = false,
  candidateIdentity = null
}) {
  if (!state.evaluationStarted) throw new HarnessRefusal('EVALUATION_NOT_STARTED', 'beginEvaluation must be called first.');
  if (state.evaluationCompleted) throw new HarnessRefusal('TEST_REUSE', 'Primary test has already been evaluated; it cannot be reopened.');
  assertCandidateHashesUnchanged(registry, state.evaluation.candidateHashes);
  if (!validation?.report?.validation?.passed) throw new HarnessRefusal('DATASET_NOT_VALID', 'Evaluation requires a validation report that passed.');
  if (validation.report.dataset?.sha256 !== state.primarySeal?.datasetSha256) {
    throw new HarnessRefusal('TEST_HASH_MISMATCH', 'Validation dataset does not match the sealed test hash.', { expected: state.primarySeal?.datasetSha256, actual: validation.report.dataset?.sha256 });
  }
  if (validation.report.dataset?.synthetic && !allowSyntheticEvaluation) {
    throw new HarnessRefusal('SYNTHETIC_EVALUATION_REFUSED', 'Synthetic fixtures are test-only and cannot enter a real Phase 6B evaluation.');
  }
  if (!validation.report.dataset?.synthetic) {
    const eligibility = validation.report.dataset?.eligibility;
    if (!eligibility?.phase6bEligible || !eligibility.scientificUse || !eligibility.fresh || eligibility.compatibilityOnly) {
      throw new HarnessRefusal('DATASET_NOT_ELIGIBLE', 'A historical or compatibility-only dataset cannot enter a fresh Phase 6B evaluation.');
    }
  }
  if (!validation.report.dataset?.synthetic && candidateIdentity?.verified !== true) {
    throw new HarnessRefusal('CANDIDATE_IDENTITY_MISSING', 'A real evaluation requires executable P0/C5 identity verification, not registry labels alone.');
  }
  const primary = validation.gameResults.filter((result) => result.setName === 'primary');
  const rows = primary.flatMap((result) => result.groups);
  const candidates = {};
  for (const id of candidateIds) {
    candidates[id] = {
      majority: confusionMatrix(rows, 'majority', id),
      strict: confusionMatrix(rows, 'strict', id)
    };
  }
  const pointDifference = (left, right) => left === null || right === null ? null : left - right;
  const majorityDifference = {
    f1: pointDifference(candidates['C5-precision-filter'].majority.f1, candidates['P0-current'].majority.f1),
    precision: pointDifference(candidates['C5-precision-filter'].majority.precision, candidates['P0-current'].majority.precision),
    recall: pointDifference(candidates['C5-precision-filter'].majority.recall, candidates['P0-current'].majority.recall),
    bootstrap95: bootstrapDifference(rows, 'majority', iterations),
    positionClusterBootstrap95: positionClusterBootstrapDifference(rows, 'majority', iterations, 0x51a7e)
  };
  const b1 = b1Reference ? { ...b1Reference, separate: true, combinedWithPrimary: false } : { separate: true, combinedWithPrimary: false, status: 'not supplied' };
  const b1Pass = Number.isFinite(Number(b1.c5TargetHits)) ? Number(b1.c5TargetHits) >= 15 : false;
  if (b1Reference && b1Reference.testOnlySynthetic === true) b1.status = 'test-only synthetic reference; not evidence';
  const checks = [
    { id: 'majority-f1-at-least-5pp', actual: majorityDifference.f1, expected: 0.05, passed: majorityDifference.f1 >= 0.05 },
    { id: 'majority-f1-lower-bound-positive', actual: majorityDifference.bootstrap95.low, expected: 0, passed: majorityDifference.bootstrap95.low > 0 },
    { id: 'majority-precision', actual: candidates['C5-precision-filter'].majority.precision, expected: { min: 0.10, deltaOverP0: 0.05 }, passed: candidates['C5-precision-filter'].majority.precision >= 0.10 && majorityDifference.precision >= 0.05 },
    { id: 'majority-recall', actual: candidates['C5-precision-filter'].majority.recall, expected: { min: 0.08, notBelowP0: true }, passed: candidates['C5-precision-filter'].majority.recall >= 0.08 && majorityDifference.recall >= 0 },
    { id: 'strict-f1-greater-than-p0', actual: candidates['C5-precision-filter'].strict.f1, expected: candidates['P0-current'].strict.f1, passed: candidates['C5-precision-filter'].strict.f1 > candidates['P0-current'].strict.f1 },
    { id: 'b1-target-hits-at-least-15', actual: b1.c5TargetHits ?? null, expected: 15, passed: b1Pass }
  ];
  const result = {
    schemaVersion: 'phase6b.evaluation.v1',
    oneShot: true,
    testReused: false,
    testId: state.evaluation.testId,
    testHash: state.evaluation.testHash,
    candidateHashes: state.evaluation.candidateHashes,
    candidateIdentity: candidateIdentity || null,
    groups: rows.length,
    positiveGroups: rows.filter((group) => group.majority === 'brilliant').length,
    candidates,
    allObservationDiagnostics: Object.fromEntries(candidateIds.map((id) => [id, allObservationDiagnostics(rows, id)])),
    segments: Object.fromEntries(candidateIds.map((id) => [id, segmentAnalyses(rows, id)])),
    majorityDifference,
    b1,
    decision: {
      promotionEligible: checks.every((check) => check.passed),
      checks,
      failed: checks.filter((check) => !check.passed).map((check) => check.id),
      note: 'A result is not a production promotion. Production approval is a separate human gate.'
    },
    limitations: ['Chessigma agreement is not Chess.com truth.', 'B1 is positive-only and remains separate.', 'No candidate tuning or repeated test look is allowed.']
  };
  completeEvaluation({ state, result });
  return result;
}

export function buildValidationReport({ evidence, registry, validation, state, approvals, collection = null, candidateIdentity = null }) {
  return {
    schemaVersion: HARNESS_SCHEMA,
    harnessVersion: HARNESS_VERSION,
    generatedAt: new Date().toISOString(),
    dryRun: true,
    collection: collection || { started: false, collectorLaunched: false, status: 'not requested' },
    evidence,
    candidates: registry,
    candidateIdentity,
    validation: validation.report,
    seal: state.primarySeal,
    approvals: approvalStatus(approvals),
    evaluation: state.evaluation?.result || { status: state.evaluationStarted ? 'started but not completed' : 'not run' }
  };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--report') options.report = argv[++index];
    else if (arg === '--freeze') options.freeze = argv[++index];
    else if (arg === '--dataset') options.dataset = argv[++index];
    else if (arg === '--phase6a-index') options.phase6aIndex = argv[++index];
    else if (arg === '--approvals') options.approvals = argv[++index];
    else if (arg === '--profile') options.profile = argv[++index];
    else if (arg === '--seal') options.seal = true;
    else if (arg === '--evaluate') options.evaluate = true;
    else throw new HarnessRefusal('ARGUMENT_UNKNOWN', `Unknown argument: ${arg}`);
  }
  return options;
}

function printHelp() {
  console.log('Usage: node scripts/phase6b/harness.mjs <verify-evidence|validate|collect> [options]');
  console.log('  verify-evidence [--freeze PATH] [--report PATH]');
  console.log('  validate --dataset PATH [--freeze PATH] [--phase6a-index PATH] [--profile synthetic-test] [--seal] [--evaluate] [--approvals PATH] [--report PATH]');
  console.log('  collect --dry-run [--approvals PATH]');
  console.log('Collection is dry-run only and never starts a collector.');
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const options = parseArgs(rest);
  if (options.help || !command) { printHelp(); return; }
  if (command === 'verify-evidence') {
    const evidence = verifyEvidence({ freezePath: options.freeze || DEFAULT_FREEZE_PATH });
    const report = { schemaVersion: 'phase6b.evidence-verification.v1', dryRun: true, evidence };
    if (options.report) writeJsonExclusive(options.report, report);
    console.log(JSON.stringify({ ok: true, checked: evidence.summary.checked, report: options.report || null }, null, 2));
    return;
  }
  if (command === 'validate') {
    if (!options.dataset) throw new HarnessRefusal('DATASET_REQUIRED', 'validate requires --dataset.');
    const freezePath = options.freeze || DEFAULT_FREEZE_PATH;
    const evidence = verifyEvidence({ freezePath });
    const freezeDocument = readJson(freezePath);
    const registry = buildCandidateRegistry(evidence);
    const approvals = readApprovals(options.approvals);
    const state = createHarnessState({ approvals });
    const dataset = readJson(options.dataset);
    const index = options.phase6aIndex ? readJson(options.phase6aIndex) : null;
    const requirements = options.profile === 'synthetic-test' ? SYNTHETIC_TEST_REQUIREMENTS : DEFAULT_REQUIREMENTS;
    if (options.profile === 'synthetic-test' && dataset.synthetic !== true) throw new HarnessRefusal('PROFILE_REFUSED', 'synthetic-test profile is only for synthetic fixtures.');
    const { loadFrozenCandidateIdentity } = await import('./candidate-identity.mjs');
    const { identity: candidateIdentity, implementations } = loadFrozenCandidateIdentity({
      expectedP0Sha256: registry.candidates['P0-current'].sha256,
      expectedC5Sha256: registry.candidates['C5-precision-filter'].sha256
    });
    const validation = validateDataset({ dataset, datasetPath: options.dataset, phase6aIndex: index, requirements, implementations, candidateIdentity });
    let collection = { started: false, collectorLaunched: false, status: 'validation only' };
    if (options.seal) {
      sealPrimary({ state, datasetReport: validation.report, approvals });
      collection = { ...collection, status: 'primary sealed in memory' };
    }
    if (options.evaluate) {
      if (!state.primarySealed) throw new HarnessRefusal('SEAL_REQUIRED', 'Evaluation requires --seal and G4 approval.');
      if (dataset.synthetic === true) throw new HarnessRefusal('SYNTHETIC_EVALUATION_REFUSED', 'Synthetic fixtures are test-only and cannot enter a real Phase 6B evaluation.');
      beginEvaluation({ state, registry, testHash: validation.report.dataset.sha256 });
      const b1 = {
        c5TargetHits: freezeDocument.b1?.c5TargetHits,
        p3TargetHits: freezeDocument.b1?.p3TargetHits,
        p0TargetHits: freezeDocument.b1?.p0TargetHits,
        source: path.relative(REPO_ROOT, path.resolve(freezePath)),
        separate: true,
        combinedWithPrimary: false
      };
      if (!Number.isFinite(Number(b1.c5TargetHits))) throw new HarnessRefusal('B1_REFERENCE_MISSING', 'Frozen B1 target-hit reference is missing.');
      evaluateFrozenCandidates({ validation, registry, state, b1Reference: b1, candidateIdentity });
      collection = { ...collection, status: 'dry-run evaluation completed in memory' };
    }
    const report = buildValidationReport({ evidence, registry, validation, state, approvals, collection, candidateIdentity });
    if (options.report) writeJsonExclusive(options.report, report);
    console.log(JSON.stringify({
      ok: validation.report.validation.passed,
      dataset: validation.report.dataset.datasetId,
      primaryGames: validation.report.sample.primaryGames,
      majorityPositives: validation.report.sample.majorityPositives,
      validationPassed: validation.report.validation.passed,
      errors: validation.report.validation.errorCount,
      sealed: state.primarySealed,
      evaluation: state.evaluation?.result?.decision?.promotionEligible ?? null,
      candidateIdentity: candidateIdentity.identitySha256,
      report: options.report || null
    }, null, 2));
    return;
  }
  if (command === 'collect') {
    if (options.dryRun !== true) throw new HarnessRefusal('COLLECTION_DISABLED', 'collect requires --dry-run; the harness never starts a collector.');
    const approvals = readApprovals(options.approvals);
    const state = createHarnessState({ approvals });
    const result = startCollection({ state, approvals, dryRun: true });
    console.log(JSON.stringify({ ok: true, ...result, collectionStarted: state.collectionStarted }, null, 2));
    return;
  }
  throw new HarnessRefusal('COMMAND_UNKNOWN', `Unknown command: ${command}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    const payload = { ok: false, code: error.code || 'HARNESS_ERROR', message: error.message, details: error.details || {} };
    console.error(JSON.stringify(payload, null, 2));
    process.exit(1);
  });
}
