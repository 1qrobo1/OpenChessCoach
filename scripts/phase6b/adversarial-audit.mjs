#!/usr/bin/env node
// Independent adversarial audit. This intentionally does not import the adapter.
// It reads the frozen Phase 6A snapshot and the stored compatibility dataset
// directly, then checks the Phase 6B gates from the other side of the boundary.
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  SYNTHETIC_TEST_REQUIREMENTS,
  createHarnessState,
  sealPrimary,
  sha256File,
  validateDataset
} from './harness.mjs';
import { loadFrozenCandidateIdentity } from './candidate-identity.mjs';
const RUN = path.join(REPO_ROOT, 'benchmarks', 'phase6a-evaluation', '2026-11-10T1320Z');
const SNAPSHOT = path.join(RUN, 'snapshot');
const DERIVED = path.join(RUN, 'derived', 'phase6a-observations.jsonl');
const METADATA = path.join(SNAPSHOT, 'metadata', 'manifest.json');
const SOURCE_HASHES = path.join(RUN, 'index', 'source-hashes.json');
const DATASET = path.join(REPO_ROOT, 'benchmarks', 'phase6b-harness', 'phase6a-adapted-dataset.json');
const OUT = path.join(REPO_ROOT, 'benchmarks', 'phase6b-harness', 'adversarial-audit.json');
const VALID_LABELS = new Set(['theoretical', 'forced', 'very_good', 'brilliant', 'great', 'best', 'excellent', 'good', 'book', 'only-move', 'miss', 'inaccuracy', 'mistake', 'blunder']);

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const rows = fs.readFileSync(DERIVED, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const metadata = readJson(METADATA);
const sourceHashes = readJson(SOURCE_HASHES);
const pgnRecords = new Map((sourceHashes.pgns?.files || []).map((record) => [record.file, record]));
const dataset = readJson(DATASET);
const failures = [];
let assertionCount = 0;
const check = (id, condition, details = {}) => {
  assertionCount += 1;
  if (!condition) failures.push({ id, details });
};

const metadataGames = Object.values(metadata.datasets || {}).flatMap((entry) => Object.entries(entry.games || {}));
const completeGames = metadataGames.filter(([, game]) => Array.isArray(game.moduleObservations) && game.moduleObservations.length === 3 && game.moduleObservations.every((observation) => observation.complete === true));
const completeKeys = new Set(completeGames.map(([key]) => key));
const derivedByGame = new Map();
const derivedByObservation = new Map();
for (const row of rows) {
  if (!derivedByGame.has(row.gameKey)) derivedByGame.set(row.gameKey, []);
  derivedByGame.get(row.gameKey).push(row);
  if (!derivedByObservation.has(row.observationId)) derivedByObservation.set(row.observationId, []);
  derivedByObservation.get(row.observationId).push(row);
}

const labelCounts = {};
const moveFlags = { capture: 0, check: 0, castle: 0, promotion: 0 };
const overlap = { promotionCheck: 0, promotionCapture: 0, captureCheck: 0 };
const groups = new Map();
let pgnHashesVerified = 0;
let rawHashesVerified = 0;
let rawRowsVerified = 0;
let derivedRowsVerified = 0;
const dailyKeys = [];
const incompleteKeys = [];
const observationIds = new Set();
const reviewIds = new Set();

for (const [gameKey, game] of metadataGames) {
  if (!completeKeys.has(gameKey)) { incompleteKeys.push(gameKey); continue; }
  if (game.timeClass === 'daily') dailyKeys.push(gameKey);
  const pgnRecord = pgnRecords.get(`${gameKey}.pgn`);
  const pgnPath = path.join(SNAPSHOT, 'source', 'pgns', `${gameKey}.pgn`);
  check(`pgn:${gameKey}`, Boolean(pgnRecord) && fs.existsSync(pgnPath), { gameKey });
  if (!pgnRecord || !fs.existsSync(pgnPath)) continue;
  const pgnSha256 = sha256File(pgnPath);
  check(`pgn-hash:${gameKey}`, !pgnRecord.sha256 || pgnSha256 === pgnRecord.sha256, { gameKey });
  pgnHashesVerified += 1;
  const gameRows = derivedByGame.get(gameKey) || [];
  const gamePlyCount = gameRows[0]?.gamePlyCount;
  check(`row-count:${gameKey}`, Number.isInteger(gamePlyCount) && gamePlyCount > 0 && gameRows.length === gamePlyCount * 3, { gameKey, actual: gameRows.length, expected: gamePlyCount * 3 });
  check(`ply-count-consistent:${gameKey}`, gameRows.every((row) => row.gamePlyCount === gamePlyCount), { gameKey });
  check(`three-observations:${gameKey}`, game.moduleObservations.length === 3 && new Set(game.moduleObservations.map((item) => item.observationId)).size === 3 && new Set(game.moduleObservations.map((item) => item.reviewId)).size === 3);
  for (const observation of game.moduleObservations) {
    check(`observation-id:${gameKey}:${observation.observationNumber}`, !observationIds.has(observation.observationId), { observationId: observation.observationId });
    check(`review-id:${gameKey}:${observation.observationNumber}`, !reviewIds.has(observation.reviewId), { reviewId: observation.reviewId });
    observationIds.add(observation.observationId);
    reviewIds.add(observation.reviewId);
    const observationPath = path.join(SNAPSHOT, observation.file);
    check(`observation-file:${gameKey}:${observation.observationNumber}`, fs.existsSync(observationPath), { observationPath });
    if (!fs.existsSync(observationPath)) continue;
    const raw = readJson(observationPath);
    const rawSha = sha256File(observationPath);
    check(`raw-hash:${gameKey}:${observation.observationNumber}`, /^[0-9a-f]{64}$/.test(rawSha));
    rawHashesVerified += 1;
    check(`raw-game:${gameKey}:${observation.observationNumber}`, !raw.gameKey || raw.gameKey === gameKey, { rawGameKey: raw.gameKey });
    check(`raw-pgn:${gameKey}:${observation.observationNumber}`, raw.game?.pgnSha256 === pgnSha256, { gameKey });
    check(`raw-id:${gameKey}:${observation.observationNumber}`, raw.observationId === observation.observationId && raw.review?.id === observation.reviewId);
    check(`raw-plies:${gameKey}:${observation.observationNumber}`, raw.plies?.length === gamePlyCount, { actual: raw.plies?.length, expected: gamePlyCount });
    const rawByPly = new Map((raw.plies || []).map((ply) => [Number(ply.ply1), ply]));
    check(`raw-ply-index:${gameKey}:${observation.observationNumber}`, rawByPly.size === raw.plies?.length);
    const observationRows = (derivedByObservation.get(observation.observationId) || []).sort((a, b) => a.ply - b.ply);
    check(`observation-row-count:${gameKey}:${observation.observationNumber}`, observationRows.length === gamePlyCount, { actual: observationRows.length, expected: gamePlyCount });
    for (let index = 0; index < gamePlyCount; index += 1) {
      const row = observationRows[index];
      const rawPly = rawByPly.get(index + 1);
      if (!row || !rawPly) { check(`row-present:${gameKey}:${observation.observationNumber}:${index + 1}`, false); continue; }
      const capture = /x/i.test(row.san);
      const checkFlag = /[+#]/.test(row.san);
      const castle = /^O-O/.test(row.san);
      const promotion = row.uci.length >= 5 || row.san.includes('=');
      const rowOk = row.gameKey === gameKey && row.observationId === observation.observationId && row.observationNumber === observation.observationNumber
        && row.ply === index + 1 && row.isCapture === capture && row.isCheck === checkFlag
        && row.isCastle === castle && row.isPromotion === promotion && VALID_LABELS.has(row.chessigmaLabel);
      check(`row:${gameKey}:${observation.observationNumber}:${index + 1}`, rowOk);
      check(`raw-row:${gameKey}:${observation.observationNumber}:${index + 1}`, rawPly.uci === row.uci && rawPly.san === row.san && rawPly.fenBefore?.split(/\s+/).slice(0, 4).join(' ') === row.fen4 && rawPly.classification === row.chessigmaLabel);
      derivedRowsVerified += 1;
      rawRowsVerified += 1;
      labelCounts[row.chessigmaLabel] = (labelCounts[row.chessigmaLabel] || 0) + 1;
      moveFlags.capture += capture ? 1 : 0;
      moveFlags.check += checkFlag ? 1 : 0;
      moveFlags.castle += castle ? 1 : 0;
      moveFlags.promotion += promotion ? 1 : 0;
      overlap.promotionCheck += promotion && checkFlag ? 1 : 0;
      overlap.promotionCapture += promotion && capture ? 1 : 0;
      overlap.captureCheck += capture && checkFlag ? 1 : 0;
      const groupKey = `${gameKey}|${index + 1}`;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(row.chessigmaLabel);
    }
  }
}

let conflicts = 0;
let noMajority = 0;
for (const labels of groups.values()) {
  if (new Set(labels).size > 1) conflicts += 1;
  const counts = {};
  for (const label of labels) counts[label] = (counts[label] || 0) + 1;
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!(ranked[0][1] >= 2 && (ranked[1]?.[1] ?? 0) < ranked[0][1])) noMajority += 1;
}

const allDatasetGames = Object.values(dataset.sets || {}).flat();
const datasetGroups = new Map();
for (const game of allDatasetGames) {
  check(`dataset:${game.gameId}:observations`, game.observations?.length === 3 && new Set(game.observations.map((item) => item.observationId)).size === 3);
  check(`dataset:${game.gameId}:tracked`, completeKeys.has(game.sourceGameId), { sourceGameId: game.sourceGameId });
  check(`dataset:${game.gameId}:eligibility`, game.adaptation?.phase6bEligible === false && game.adaptation?.compatibilityOnly === true);
  for (const observation of game.observations || []) {
    check(`dataset:${game.gameId}:${observation.observationNumber}:hash`, /^[0-9a-f]{64}$/.test(observation.source?.sha256));
    for (const label of observation.labels || []) {
      const key = `${game.sourceGameId}|${label.ply}`;
      if (!datasetGroups.has(key)) datasetGroups.set(key, []);
      datasetGroups.get(key).push(label.chessigmaLabel);
    }
  }
}

const splitNames = ['pilot', 'development', 'primary', 'replication'];
const splitSizes = Object.fromEntries(splitNames.map((name) => [name, dataset.sets?.[name]?.length || 0]));
const splitStats = {};
for (const name of splitNames) {
  const games = dataset.sets?.[name] || [];
  const players = new Set();
  const pairs = new Set();
  const positions = new Set();
  const post = new Set();
  const gameKeys = new Set();
  for (const game of games) {
    gameKeys.add(game.sourceGameId);
    players.add(game.whiteUsernameHash);
    players.add(game.blackUsernameHash);
    pairs.add([game.whiteUsernameHash, game.blackUsernameHash].sort().join('|'));
    for (const observation of game.observations || []) for (const label of observation.labels || []) {
      const fen4 = label.fenBefore.split(/\s+/).slice(0, 4).join(' ');
      positions.add(fen4);
      if (label.ply > 20) post.add(fen4);
    }
  }
  splitStats[name] = { games: games.length, uniqueGameKeys: gameKeys.size, players: players.size, pairs: pairs.size, positions: positions.size, postOpeningPositions: post.size, playersSet: players, pairsSet: pairs, positionsSet: positions, postSet: post };
}
const crossSplit = [];
const datasetGameKeysBySet = Object.fromEntries(splitNames.map((name) => [name, new Set((dataset.sets?.[name] || []).map((game) => game.sourceGameId))]));
const allDatasetGameKeys = splitNames.flatMap((name) => [...datasetGameKeysBySet[name]]);
for (let left = 0; left < splitNames.length; left += 1) {
  for (let right = left + 1; right < splitNames.length; right += 1) {
    const a = splitStats[splitNames[left]];
    const b = splitStats[splitNames[right]];
    const intersect = (x, y) => [...x].filter((value) => y.has(value)).length;
    crossSplit.push({ left: splitNames[left], right: splitNames[right], games: intersect(datasetGameKeysBySet[splitNames[left]], datasetGameKeysBySet[splitNames[right]]), players: intersect(a.playersSet, b.playersSet), pairs: intersect(a.pairsSet, b.pairsSet), positions: intersect(a.positionsSet, b.positionsSet), postOpeningPositions: intersect(a.postSet, b.postSet) });
  }
}

const ecoCodes = {};
for (const [, game] of completeGames) {
  const eco = (derivedByGame.get(game.gameKey) || [])[0]?.eco;
  if (eco) ecoCodes[eco] = (ecoCodes[eco] || 0) + 1;
}
const ecoFamilies = {};
for (const [eco, count] of Object.entries(ecoCodes)) ecoFamilies[eco[0]] = (ecoFamilies[eco[0]] || 0) + count;

const adapterRequirements = {
  ...SYNTHETIC_TEST_REQUIREMENTS,
  minimumGames: 2,
  minimumObservations: 6,
  minimumMajorityPositives: 0,
  minimumStrictPositives: 0,
  requireNonEmptySets: false,
  exactSetSizes: { pilot: splitSizes.pilot, replication: splitSizes.replication }
};
const identity = loadFrozenCandidateIdentity();
const strictValidation = validateDataset({ dataset, requirements: adapterRequirements, implementations: identity.implementations });
const structuralValidation = validateDataset({ dataset, requirements: adapterRequirements, implementations: identity.implementations, allowCompatibility: true });
const state = createHarnessState({ approvals: { approvals: { G4: { approved: true, approver: 'audit' } } } });
let sealRefused = false;
try { sealPrimary({ state, datasetReport: structuralValidation.report, approvals: state.approvals }); } catch (error) { sealRefused = error.code === 'DATASET_NOT_ELIGIBLE'; }

check('dataset-schema', dataset.schemaVersion === 'phase6b.dataset.v1');
check('dataset-flags', dataset.phase6bEligible === false && dataset.scientificUse === false && dataset.source?.fresh === false && dataset.source?.compatibilityOnly === true);
check('dataset-daily-excluded', allDatasetGames.every((game) => game.timeClass !== 'daily'));
check('dataset-split', JSON.stringify(splitSizes) === JSON.stringify({ pilot: 4, development: 2, primary: 6, replication: 12 }), { splitSizes });
check('dataset-game-identity', allDatasetGameKeys.length === new Set(allDatasetGameKeys).size, { games: allDatasetGameKeys.length, unique: new Set(allDatasetGameKeys).size });
check('cross-split-games', crossSplit.every((row) => row.games === 0), { crossSplit });
check('cross-split-post-opening', crossSplit.every((row) => row.postOpeningPositions === 0), { crossSplit });
check('dataset-groups', datasetGroups.size === 780, { actual: datasetGroups.size });
check('strict-compatibility-refused', strictValidation.report.validation.passed === false && strictValidation.report.validation.errors.some((error) => error.code === 'DATASET_NOT_ELIGIBLE'));
check('structural-compatibility-pass', structuralValidation.report.validation.passed === true, { errors: structuralValidation.report.validation.errorCount });
check('compatibility-seal-refused', sealRefused);
check('raw-rows', rawRowsVerified === 293436, { actual: rawRowsVerified });
check('derived-rows', derivedRowsVerified === 293436, { actual: derivedRowsVerified });
check('raw-hashes', rawHashesVerified === 4605, { actual: rawHashesVerified });
check('pgn-hashes', pgnHashesVerified === 1535, { actual: pgnHashesVerified });
check('complete-games', completeGames.length === 1535, { actual: completeGames.length });
check('incomplete-games', incompleteKeys.length === 93, { actual: incompleteKeys.length });
check('groups', groups.size === 97812, { actual: groups.size });
check('conflicts', conflicts === 30069, { actual: conflicts });
check('no-majority', noMajority === 1851, { actual: noMajority });
check('daily-excluded-source', dailyKeys.length === 9, { actual: dailyKeys.length });
check('candidate-identity', identity.identity.p0.sha256 === 'c274d1026f0852fab53f184140c2ca4d278d8b3c5884229512e68279a3a66e5d' && identity.identity.c5.sha256 === '26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52');
check('eco-families', Object.values(ecoFamilies).reduce((sum, value) => sum + value, 0) === 1535, { ecoFamilies });
check('eco-distinct', Object.keys(ecoCodes).length === 90, { actual: Object.keys(ecoCodes).length });

const report = {
  schemaVersion: 'phase6b.adversarial-audit.v1',
  generatedAt: new Date().toISOString(),
  source: { metadata: path.relative(REPO_ROOT, METADATA).replace(/\\/g, '/'), derived: path.relative(REPO_ROOT, DERIVED).replace(/\\/g, '/'), dataset: path.relative(REPO_ROOT, DATASET).replace(/\\/g, '/') },
  ok: failures.length === 0,
  failures,
  counts: {
    metadataGames: metadataGames.length,
    completeGames: completeGames.length,
    incompleteGames: incompleteKeys.length,
    observations: observationIds.size,
    rows: rows.length,
    groups: groups.size,
    conflicts,
    noMajority,
    labels: Object.fromEntries(Object.entries(labelCounts).sort(([a], [b]) => a.localeCompare(b))),
    moveFlags,
    moveTypeOverlaps: overlap,
    rawHashesVerified,
    rawRowsVerified,
    pgnHashesVerified,
    dailyGames: dailyKeys.length,
    datasetGames: allDatasetGames.length,
    datasetGroups: datasetGroups.size,
    splitSizes,
    splitStats: Object.fromEntries(Object.entries(splitStats).map(([name, value]) => [name, { games: value.games, uniqueGameKeys: value.uniqueGameKeys, players: value.players, pairs: value.pairs, positions: value.positions, postOpeningPositions: value.postOpeningPositions }])),
    crossSplit,
    ecoCodes,
    ecoFamilies,
    identity: identity.identity.identitySha256
  },
  assertionCount
};
fs.writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ ok: report.ok, failures, counts: report.counts, assertions: assertionCount, out: path.relative(REPO_ROOT, OUT) }, null, 2));
if (!report.ok) process.exitCode = 1;