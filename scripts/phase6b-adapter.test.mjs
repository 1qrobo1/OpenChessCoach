import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_REQUIREMENTS,
  SYNTHETIC_TEST_REQUIREMENTS,
  allObservationDiagnostics,
  bootstrapDifference,
  confusionMatrix,
  createHarnessState,
  positionClusterBootstrapDifference,
  sealPrimary,
  segmentAnalyses,
  validateDataset,
  wilsonInterval
} from './phase6b/harness.mjs';
import { buildPhase6aAdapterDataset } from './phase6b/phase6a-adapter.mjs';
import { loadFrozenCandidateIdentity } from './phase6b/candidate-identity.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adapterRequirements = {
  ...SYNTHETIC_TEST_REQUIREMENTS,
  minimumGames: 2,
  minimumObservations: 6,
  minimumMajorityPositives: 0,
  minimumStrictPositives: 0,
  requireNonEmptySets: false,
  exactSetSizes: { pilot: 2, replication: 2 }
};

function makeAdapterDataset() {
  return buildPhase6aAdapterDataset({
    pilot: 2,
    development: 0,
    primary: 2,
    replication: 2,
    compatibilitySample: true,
    sample: 6,
    write: false
  }).dataset;
}

test('Phase 6A adapter preserves three observation identities and conflicting labels', () => {
  const dataset = makeAdapterDataset();
  assert.equal(dataset.phase6bEligible, false);
  assert.equal(dataset.scientificUse, false);
  assert.equal(dataset.synthetic, false);
  const games = Object.values(dataset.sets).flat();
  assert.equal(games.length, 6);
  for (const game of games) {
    assert.equal(game.observations.length, 3);
    assert.equal(new Set(game.observations.map((item) => item.observationId)).size, 3);
    assert.equal(new Set(game.observations.map((item) => item.reviewId)).size, 3);
    for (const observation of game.observations) {
      assert.equal(observation.labelSource, 'chessigma');
      assert.equal(observation.labels.length, observation.engine ? Object.keys(observation.engine).length : 0);
      assert.match(observation.source.sha256, /^[0-9a-f]{64}$/);
      for (const label of observation.labels) {
        assert.match(label.rawLabelRecordSha256, /^[0-9a-f]{64}$/);
        assert.equal(label.sourceObservationId, observation.observationId);
      }
    }
  }
  const labelsByPly = games.flatMap((game) => {
    const map = new Map();
    for (const observation of game.observations) {
      for (const label of observation.labels) {
        if (!map.has(label.ply)) map.set(label.ply, []);
        map.get(label.ply).push(label.chessigmaLabel);
      }
    }
    return [...map.values()];
  });
  assert.ok(labelsByPly.some((labels) => new Set(labels).size > 1));
});

test('Phase 6A adapter is deterministic and validates exact alignment', () => {
  const first = makeAdapterDataset();
  const second = makeAdapterDataset();
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  const validation = validateDataset({
    dataset: first,
    requirements: adapterRequirements,
    allowCompatibility: true,
    implementations: loadFrozenCandidateIdentity({ repoRoot }).implementations
  });
  assert.equal(validation.report.validation.passed, true, JSON.stringify(validation.report.validation.errors.slice(0, 5)));
  assert.equal(validation.report.sample.primaryGames, 2);
  assert.ok(validation.report.validation.warnings.some((warning) => warning.code === 'ENGINE_BEST_MOVE_ILLEGAL') === false);
});

test('pilot and replication sizes are exact, not minima', () => {
  const dataset = makeAdapterDataset();
  const validation = validateDataset({
    dataset,
    requirements: { ...adapterRequirements, exactSetSizes: { pilot: 200, replication: 1000 } },
    allowCompatibility: true,
    implementations: loadFrozenCandidateIdentity({ repoRoot }).implementations
  });
  assert.ok(validation.report.validation.errors.some((error) => error.code === 'SET_SIZE_EXACT' && error.check.id === 'exact:pilot'));
  assert.ok(validation.report.validation.errors.some((error) => error.code === 'SET_SIZE_EXACT' && error.check.id === 'exact:replication'));
});

test('Wilson intervals are deterministic and bounded', () => {
  const interval = wilsonInterval(5, 10);
  assert.ok(interval.low > 0.23 && interval.low < 0.24);
  assert.ok(interval.high > 0.76 && interval.high < 0.77);
  assert.equal(wilsonInterval(0, 0), null);
});

test('position-cluster bootstrap and all-observation diagnostics are separate from game inference', () => {
  const validation = validateDataset({
    dataset: makeAdapterDataset(),
    requirements: adapterRequirements,
    allowCompatibility: true,
    implementations: loadFrozenCandidateIdentity({ repoRoot }).implementations
  });
  const rows = validation.primaryGroups;
  const first = positionClusterBootstrapDifference(rows, 'majority', 25);
  const second = positionClusterBootstrapDifference(rows, 'majority', 25);
  assert.deepEqual(first, second);
  assert.ok(first.low <= first.high);
  const diagnostics = allObservationDiagnostics(rows, 'P5-test');
  assert.equal(diagnostics.independent, false);
  assert.equal(diagnostics.rows, rows.length * 3);
  const segments = segmentAnalyses(rows, 'P5-test');
  for (const dimension of ['rating', 'timeClass', 'color', 'outcome', 'ecoCode', 'ecoFamily', 'phase', 'moveType']) {
    assert.ok(Array.isArray(segments[dimension]), dimension);
  }
});

test('C5 is loaded from the frozen source rather than a registry label', () => {
  const { identity, implementations } = loadFrozenCandidateIdentity({ repoRoot });
  assert.equal(identity.verified, true);
  assert.equal(identity.c5.extractedExecutable, true);
  assert.equal(identity.p0.path, 'packages/chess-core/src/index.js');
  assert.equal(identity.c5.sha256, '26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52');
  const base = {
    baseType: 'brilliant',
    moveType: 'capture',
    features: { top: true, lossCp: 200, gapCp: 50, winAfter: 0.85, legalMoveCount: 5, completeAlternatives: true }
  };
  assert.equal(implementations.classify('C5-precision-filter', base), 'brilliant');
  assert.equal(implementations.classify('C5-precision-filter', { ...base, features: { ...base.features, gapCp: 49 } }), 'best');
  assert.equal(implementations.classify('P0-current', base), 'brilliant');
});

test('exact-size requirements remain 200 pilot and 1000 replication in the default profile', () => {
  assert.deepEqual(DEFAULT_REQUIREMENTS.exactSetSizes, { pilot: 200, replication: 1000 });
  assert.equal(DEFAULT_REQUIREMENTS.ecoFamilyMax, 0.12);
});

test('compatibility data is rejected by default and cannot be sealed as a primary test', () => {
  const dataset = makeAdapterDataset();
  const implementations = loadFrozenCandidateIdentity({ repoRoot }).implementations;
  const strict = validateDataset({ dataset, requirements: adapterRequirements, implementations });
  assert.equal(strict.report.validation.passed, false);
  assert.ok(strict.report.validation.errors.some((error) => error.code === 'DATASET_NOT_ELIGIBLE'));

  const structural = validateDataset({ dataset, requirements: adapterRequirements, implementations, allowCompatibility: true });
  assert.equal(structural.report.validation.passed, true);
  assert.equal(structural.report.dataset.compatibilityOnly, true);
  assert.equal(structural.report.dataset.phase6bEligible, false);
  const state = createHarnessState({ approvals: { approvals: { G4: { approved: true, approver: 'audit' } } } });
  assert.throws(
    () => sealPrimary({ state, datasetReport: structural.report, approvals: state.approvals }),
    (error) => error.code === 'DATASET_NOT_ELIGIBLE'
  );
  assert.equal(state.primarySealed, false);
});

test('undefined F1 and missing observation predictions are not converted to negatives', () => {
  assert.equal(confusionMatrix([], 'majority', 'C5-precision-filter').f1, null);
  const rows = [{ gameId: 'g1', ply: 1, majority: 'best', labels: ['best'], predictions: { 'C5-precision-filter': 'not-brilliant' } }];
  const matrix = confusionMatrix(rows, 'majority', 'C5-precision-filter');
  assert.equal(matrix.f1, null);
  const bootstrap = bootstrapDifference(rows, 'majority', 10);
  assert.equal(bootstrap.definedIterations, 0);
  assert.equal(bootstrap.undefinedIterations, 10);
  assert.equal(bootstrap.low, null);
  const diagnostic = allObservationDiagnostics(rows, 'C5-precision-filter');
  assert.equal(diagnostic.missingPredictions, 1);
  assert.equal(diagnostic.excludedPrediction, 1);
  assert.equal(diagnostic.denominator, 0);
});

test('candidate identity rejects an altered C5 source even when no expected hash is supplied', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'phase6b-identity-audit-'));
  const altered = path.join(directory, 'chessigma-optimize.mjs');
  fs.writeFileSync(altered, `${fs.readFileSync(path.join(repoRoot, 'scripts/phase6a/chessigma-optimize.mjs'), 'utf8')}\n// adversarial mutation\n`);
  try {
    assert.throws(
      () => loadFrozenCandidateIdentity({ repoRoot, c5Path: altered }),
      (error) => error.code === 'CANDIDATE_ARTIFACT_MISMATCH' || error.code === 'CANDIDATE_IDENTITY_MISMATCH'
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
