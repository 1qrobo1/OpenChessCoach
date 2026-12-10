const test = require('node:test');
const assert = require('node:assert/strict');
const { replayPgn, classifyMove, estimateGameRating, lichessGameAccuracy, performanceRatingFromResult, shouldRecheckMove } = require('@openchesscoach/core');
const { engineSettings } = require('../src/engine');
const { reviewGame } = require('../src/review');

// Frozen snapshot of the pre-refactor sequential reviewGame implementation,
// used to prove the memoized/concurrent version produces identical output.
async function referenceReviewGame(pgn, depth = 14, analyze) {
  const game = replayPgn(pgn);
  if (!game.records.length) throw new Error('The PGN does not contain any playable moves.');
  const records = game.records.map((record) => ({ ...record }));
  const initialResults = [];

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const before = await analyze(record.prevFen, depth, undefined, undefined, 3);
    const after = await analyze(record.fen, depth);
    const classification = classifyMove(record, index, records, before, after);
    initialResults[index] = { before, after, classification };
    records[index] = { ...record, engineBefore: before, engineAfter: after, classification };
  }

  const verificationResults = new Map();
  const verificationDepth = depth + 4;
  for (let index = 0; index < records.length; index += 1) {
    const precedingError = ['miss', 'mistake', 'blunder'].includes(initialResults[index - 1]?.classification.type);
    if (!shouldRecheckMove(initialResults[index].classification) && !precedingError) continue;
    const record = records[index];
    const before = await analyze(record.prevFen, verificationDepth, undefined, undefined, 3);
    const after = await analyze(record.fen, verificationDepth);
    verificationResults.set(index, { before, after });
  }

  const finalRecords = records.map((record) => ({ ...record }));
  let recheckedMoves = 0;
  let uncertainMoves = 0;
  for (let index = 0; index < finalRecords.length; index += 1) {
    const record = finalRecords[index];
    const verification = verificationResults.get(index);
    const before = verification?.before || initialResults[index].before;
    const after = verification?.after || initialResults[index].after;
    const classification = classifyMove(record, index, finalRecords, before, after);
    const initialType = initialResults[index].classification.type;
    const changed = classification.type !== initialType;
    if (verification) recheckedMoves += 1;
    if (changed) uncertainMoves += 1;
    finalRecords[index] = {
      ...record,
      engineBefore: before,
      engineAfter: after,
      classification,
      ...(verification || changed ? {
        verification: {
          status: changed ? 'uncertain' : 'confirmed',
          initialType,
          confirmedType: classification.type,
          initialLoss: initialResults[index].classification.loss,
          confirmedLoss: classification.loss,
          ...(verification ? { depth: verificationDepth } : { reason: 'classification changed after a preceding move was reclassified' })
        }
      } : {})
    };
  }

  const summaries = ['w', 'b'].reduce((result, color) => {
    const moves = finalRecords.filter((record) => record.color === color && record.classification.type !== 'book');
    const accuracy = lichessGameAccuracy(finalRecords, color);
    const oppositeColor = color === 'w' ? 'b' : 'w';
    const opponentAccuracy = lichessGameAccuracy(finalRecords, oppositeColor);
    const playerElo = game.headers[color === 'w' ? 'WhiteElo' : 'BlackElo'];
    const opponentElo = game.headers[color === 'w' ? 'BlackElo' : 'WhiteElo'];
    result[color] = {
      accuracy,
      gameRating: estimateGameRating(accuracy, opponentAccuracy, playerElo, opponentElo),
      performanceRating: performanceRatingFromResult(opponentElo, game.headers.Result, color),
      averageCentipawnLoss: Number(moves.length
        ? moves.reduce((sum, record) => sum + Number(record.classification.centipawnLoss || 0), 0) / moves.length
        : 0).toFixed(1),
      counts: moves.reduce((counts, record) => { counts[record.classification.type] = (counts[record.classification.type] || 0) + 1; return counts; }, {})
    };
    return result;
  }, {});

  return {
    pgn,
    headers: game.headers,
    finalFen: game.finalFen,
    analysisSettings: {
      engine: initialResults.find((result) => result.before.engineName)?.before.engineName || 'Stockfish',
      depth,
      verificationDepth,
      classificationMultiPv: 3,
      classifierProfile: 'none',
      ratingAdaptive: false,
      ...engineSettings,
      recheckedMoves,
      uncertainMoves
    },
    records: finalRecords,
    summaries
  };
}

const fixturePgn = '[Event "Concurrency parity fixture"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Nc3 Nf6 *';

// Deterministic engine stub: eval derived from the FEN string so repeated
// searches of the same position always agree.
function makeDeterministicAnalyze(calls) {
  return (fen, depth, _onUpdate, _signal, multiPv = 1) => {
    const key = `${fen}|${depth}|${multiPv}`;
    calls.push(key);
    let hash = 0;
    for (const ch of fen) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
    const rawCp = ((hash % 41) - 20) * 15;
    return Promise.resolve({
      rawCp,
      bestMove: 'e2e4',
      bestMoveUci: 'e2e4',
      alternatives: [1, 2, 3].map((rank) => ({ rank, rawCp: rawCp - rank * 40, bestMoveUci: rank === 1 ? 'e2e4' : `a${rank}a${rank + 1}`, depth })),
      depth,
      engineName: 'Deterministic stub'
    });
  };
}

// Calm, zero-eval stub: no move exceeds a recheck threshold, so only the
// primary depth is ever searched — making engine call counts deterministic.
function makeCalmAnalyze(calls = []) {
  return (fen, depth, _onUpdate, _signal, multiPv = 1) => {
    calls.push(`${fen}|${depth}|${multiPv}`);
    return Promise.resolve({ rawCp: 0, bestMoveUci: 'e2e4', alternatives: [], depth, engineName: 'Calm stub' });
  };
}

function normalize(review) {
  const { estimatedGameLevel, records, ...rest } = review;
  return {
    ...rest,
    records: records.map(({ tacticalThreat, ...record }) => record)
  };
}

test('concurrent memoized review matches the sequential reference output exactly', async () => {
  const reference = await referenceReviewGame(fixturePgn, 14, makeDeterministicAnalyze([]));
  const sequential = await reviewGame(fixturePgn, 14, makeDeterministicAnalyze([]), { concurrency: 1 });
  const parallel = await reviewGame(fixturePgn, 14, makeDeterministicAnalyze([]), { concurrency: 4 });

  assert.deepEqual(parallel, sequential);
  assert.deepEqual(normalize(sequential), normalize(reference));
  assert.deepEqual(normalize(parallel), normalize(reference));
});

test('memoization reduces the engine search count for chained positions', async () => {
  const oldCalls = [];
  await referenceReviewGame(fixturePgn, 14, makeCalmAnalyze(oldCalls));
  const newCalls = [];
  await reviewGame(fixturePgn, 14, makeCalmAnalyze(newCalls), { concurrency: 4 });

  const plies = replayPgn(fixturePgn).records.length;
  assert.equal(oldCalls.length, plies * 2, 'reference searches two requests per ply without reuse');
  assert.equal(new Set(oldCalls).size, plies * 2);
  assert.equal(newCalls.length, plies + 1, 'every position is searched exactly once at the primary depth');
  assert.equal(newCalls.length < oldCalls.length, true);
});

test('concurrency cap is respected during the review', async () => {
  let active = 0;
  let maxActive = 0;
  const analyze = async (fen, depth, _onUpdate, _signal, multiPv = 1) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [], depth, engineName: 'Gate stub' };
  };

  await reviewGame(fixturePgn, 14, analyze, { concurrency: 2 });
  assert.ok(maxActive <= 2, `observed ${maxActive} concurrent engine calls with a cap of 2`);
});

test('a signal abort rejection still surfaces as a review failure', async () => {
  const controller = new AbortController();
  const analyze = (fen, depth, _onUpdate, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('Analysis cancelled')); return; }
    signal?.addEventListener('abort', () => reject(new Error('Analysis cancelled')), { once: true });
  });
  const review = reviewGame(fixturePgn, 14, analyze, { signal: controller.signal });
  controller.abort();
  await assert.rejects(review, /Analysis cancelled/);
});
