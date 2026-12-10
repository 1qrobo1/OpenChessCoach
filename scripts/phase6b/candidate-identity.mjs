#!/usr/bin/env node
// Read-only executable identity verification for the frozen Phase 6B candidates.
// P0 is loaded through the production package entry point. C5 is extracted from
// the frozen Phase 6A source text and executed in an isolated VM context; the
// extraction never imports or runs the Phase 6A evaluation script itself.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { HarnessRefusal, REPO_ROOT, sha256File, sha256Text, sha256Value } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const EXPECTED_P0_SHA256 = 'c274d1026f0852fab53f184140c2ca4d278d8b3c5884229512e68279a3a66e5d';
export const EXPECTED_C5_SHA256 = '26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52';
export const EXPECTED_C5_DEFINITION_SHA256 = 'fe67a77a3f795db909c83d42878d9b7bfd915ea166e3e4ad61fe31492df3db1c';
export const EXPECTED_C5_FUNCTION_SHA256 = 'ece413a43ab9538c174b8f5087927dfa0724a24decbd1e0359c39519a9380266';

function balancedSlice(source, startIndex, open, close) {
  if (startIndex < 0 || source[startIndex] !== open) throw new HarnessRefusal('CANDIDATE_SOURCE_UNPARSEABLE', `Expected ${open} at offset ${startIndex}.`);
  let depth = 0;
  let inString = null;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;
  for (let index = startIndex; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (inLineComment) {
      if (character === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (character === '*' && next === '/') { inBlockComment = false; index += 1; }
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === inString) inString = null;
      continue;
    }
    if (character === '/' && next === '/') { inLineComment = true; index += 1; continue; }
    if (character === '/' && next === '*') { inBlockComment = true; index += 1; continue; }
    if (character === '"' || character === "'" || character === '`') { inString = character; continue; }
    if (character === open) depth += 1;
    else if (character === close) {
      depth -= 1;
      if (depth === 0) return { text: source.slice(startIndex, index + 1), start: startIndex, end: index + 1 };
    }
  }
  throw new HarnessRefusal('CANDIDATE_SOURCE_UNPARSEABLE', `Unbalanced ${open}${close} in frozen candidate source.`);
}

function lineRange(source, start, end) {
  return {
    startLine: source.slice(0, start).split('\n').length,
    endLine: source.slice(0, end).split('\n').length
  };
}

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  if (start < 0) throw new HarnessRefusal('CANDIDATE_SOURCE_UNPARSEABLE', `Function ${name} is absent from the frozen candidate source.`);
  const brace = source.indexOf('{', start);
  const block = balancedSlice(source, brace, '{', '}');
  return { text: source.slice(start, block.end), ...lineRange(source, start, block.end), sha256: sha256Text(source.slice(start, block.end)) };
}

function extractCandidates(source) {
  const marker = 'const CANDIDATES';
  const start = source.indexOf(marker);
  if (start < 0) throw new HarnessRefusal('CANDIDATE_SOURCE_UNPARSEABLE', 'CANDIDATES declaration is absent from the frozen candidate source.');
  const bracket = source.indexOf('[', start);
  const array = balancedSlice(source, bracket, '[', ']');
  const text = `const CANDIDATES = Object.freeze(${array.text});`;
  return { text, declaration: source.slice(start, array.end), ...lineRange(source, start, array.end), sha256: sha256Text(text) };
}

function parseFrozenCandidates(candidateSource) {
  const candidates = extractCandidates(candidateSource);
  const candidateType = extractFunction(candidateSource, 'candidateType');
  const context = Object.create(null);
  vm.createContext(context);
  vm.runInContext(
    `${candidates.text}\n${candidateType.text}\nthis.__candidates = CANDIDATES; this.__candidateType = candidateType;`,
    context,
    { timeout: 1000, filename: 'frozen-phase6a-c5-snippet.js' }
  );
  const definitions = context.__candidates;
  const classifyFn = context.__candidateType;
  if (!Array.isArray(definitions) || typeof classifyFn !== 'function') {
    throw new HarnessRefusal('CANDIDATE_SOURCE_UNPARSEABLE', 'The frozen C5 snippets did not produce an executable candidate definition.');
  }
  const c5 = definitions.find((candidate) => candidate?.id === 'C5-precision-filter');
  if (!c5) throw new HarnessRefusal('CANDIDATE_SOURCE_UNPARSEABLE', 'C5-precision-filter is absent from the frozen candidate definitions.');
  return { definitions, c5, classify: (row) => classifyFn(c5, row), candidates, candidateType };
}

function expectedC5Definition(c5) {
  return {
    id: 'C5-precision-filter',
    kind: 'precisionFilter',
    minimumLoss: 200,
    minimumWin: 0.70,
    maximumWin: 0.85,
    minimumGap: 50,
    requireCompleteAlternatives: true
  };
}

export function loadFrozenCandidateIdentity({
  repoRoot = REPO_ROOT,
  p0Path = 'packages/chess-core/src/index.js',
  c5Path = 'scripts/phase6a/chessigma-optimize.mjs',
  expectedP0Sha256 = EXPECTED_P0_SHA256,
  expectedC5Sha256 = EXPECTED_C5_SHA256,
  expectedC5DefinitionSha256 = EXPECTED_C5_DEFINITION_SHA256,
  expectedC5FunctionSha256 = EXPECTED_C5_FUNCTION_SHA256
} = {}) {
  const requireFromRepo = createRequire(path.join(repoRoot, 'package.json'));
  const p0File = path.isAbsolute(p0Path) ? p0Path : path.resolve(repoRoot, p0Path);
  if (!fs.existsSync(p0File)) throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISSING', `P0 source not found: ${p0File}`);
  const p0Sha256 = sha256File(p0File);
  if (expectedP0Sha256 && p0Sha256 !== expectedP0Sha256) {
    throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISMATCH', 'P0 source hash does not match the frozen hash.', { expected: expectedP0Sha256, actual: p0Sha256, path: p0File });
  }
  let resolvedP0;
  try { resolvedP0 = fs.realpathSync(requireFromRepo.resolve('@openchesscoach/core')); }
  catch (error) { throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISMATCH', `The production package entry point cannot be resolved: ${error.message}`); }
  if (path.resolve(resolvedP0) !== path.resolve(p0File)) {
    throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISMATCH', 'The loaded production package does not resolve to the frozen P0 source.', { expected: p0File, actual: resolvedP0 });
  }
  let p0Module;
  try { p0Module = requireFromRepo('@openchesscoach/core'); }
  catch (error) { throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISMATCH', `The production package cannot be loaded: ${error.message}`); }
  if (typeof p0Module?.classifyMove !== 'function') {
    throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISMATCH', 'The production package does not expose classifyMove.');
  }

  const c5File = path.isAbsolute(c5Path) ? c5Path : path.resolve(repoRoot, c5Path);
  if (!fs.existsSync(c5File)) throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISSING', `C5 source not found: ${c5File}`);
  const c5Sha256 = sha256File(c5File);
  if (expectedC5Sha256 && c5Sha256 !== expectedC5Sha256) {
    throw new HarnessRefusal('CANDIDATE_ARTIFACT_MISMATCH', 'C5 source hash does not match the frozen hash.', { expected: expectedC5Sha256, actual: c5Sha256, path: c5File });
  }
  const parsed = parseFrozenCandidates(fs.readFileSync(c5File, 'utf8'));
  const expectedDefinition = expectedC5Definition(parsed.c5);
  const actualDefinition = Object.fromEntries(Object.keys(expectedDefinition).map((key) => [key, parsed.c5[key]]));
  if (sha256Value(actualDefinition) !== sha256Value(expectedDefinition)) {
    throw new HarnessRefusal('CANDIDATE_IDENTITY_MISMATCH', 'The extracted C5 definition does not match the frozen rule.', { expected: expectedDefinition, actual: actualDefinition });
  }
  if (sha256Value(actualDefinition) !== expectedC5DefinitionSha256) {
    throw new HarnessRefusal('CANDIDATE_IDENTITY_MISMATCH', 'The extracted C5 definition hash does not match the frozen definition.', { expected: expectedC5DefinitionSha256, actual: sha256Value(actualDefinition) });
  }
  if (parsed.candidateType.sha256 !== expectedC5FunctionSha256) {
    throw new HarnessRefusal('CANDIDATE_IDENTITY_MISMATCH', 'The extracted C5 candidateType function hash does not match the frozen function.', { expected: expectedC5FunctionSha256, actual: parsed.candidateType.sha256 });
  }
  const identity = {
    schemaVersion: 'phase6b.candidate-identity.v1',
    verified: true,
    generatedAt: null,
    p0: {
      id: 'P0-current',
      path: path.relative(repoRoot, p0File).replace(/\\/g, '/'),
      resolvedPath: path.relative(repoRoot, resolvedP0).replace(/\\/g, '/'),
      sha256: p0Sha256,
      packageEntryPointMatchesFrozenSource: true,
      executable: 'require("@openchesscoach/core").classifyMove'
    },
    c5: {
      id: 'C5-precision-filter',
      path: path.relative(repoRoot, c5File).replace(/\\/g, '/'),
      sha256: c5Sha256,
      candidateDefinition: actualDefinition,
      candidateDefinitionSha256: sha256Value(actualDefinition),
      candidateDeclarationSha256: parsed.candidates.sha256,
      candidateDeclarationLines: { start: parsed.candidates.startLine, end: parsed.candidates.endLine },
      candidateFunctionSha256: parsed.candidateType.sha256,
      candidateFunctionLines: { start: parsed.candidateType.startLine, end: parsed.candidateType.endLine },
      extractedExecutable: true
    }
  };
  identity.identitySha256 = sha256Value(identity);
  const implementations = {
    schemaVersion: 'phase6b.candidate-implementations.v1',
    identitySha256: identity.identitySha256,
    classify(candidateId, row) {
      if (candidateId === 'P0-current') return row.baseType;
      if (candidateId === 'C5-precision-filter') return parsed.classify(row);
      throw new HarnessRefusal('CANDIDATE_UNKNOWN', `Unknown candidate: ${candidateId}`);
    }
  };
  return { identity, implementations };
}

export function verifyFrozenCandidateIdentity(repoRoot = REPO_ROOT, expected = {}) {
  return loadFrozenCandidateIdentity({ repoRoot, ...expected }).identity;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const identity = verifyFrozenCandidateIdentity();
    console.log(JSON.stringify(identity, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error.code || 'CANDIDATE_IDENTITY_ERROR', message: error.message, details: error.details || {} }, null, 2));
    process.exit(1);
  }
}
