// Measures S3 on synthetic games: questions needed at 5/15/30% corruption, and
// timing and memory for a 102-ply game with 30% corrupted cells. Reports only.
const { prng, randomGame, corruptedSheet } = require('./synthetic-sheet');
const { decodeSheet, confirmAll } = require('../src/index');

const GAMES = Number(process.env.S3_GAMES || 200);
const PLIES = 102;
const SEED = 20260101;

for (const rate of [0.05, 0.15, 0.3]) {
  const random = prng(SEED + Math.round(rate * 100));
  let questions = 0;
  let corrupted = 0;
  let ambiguous = 0;
  let mismatches = 0;
  for (let g = 0; g < GAMES; g += 1) {
    const line = randomGame(PLIES, random);
    const built = corruptedSheet(line, rate, random);
    corrupted += built.corrupted;
    ambiguous += built.ambiguous;
    const { sheet, questions: asked } = confirmAll(built.sheet, (q) => line[q.index]);
    questions += asked.length;
    const decoded = decodeSheet(sheet);
    if (decoded.status !== 'complete' || decoded.plies.map((p) => p.san).join() !== line.join()) mismatches += 1;
  }
  console.log(`rate ${rate * 100}%: games ${GAMES}, corrupted cells ${corrupted}, ambiguous cells ${ambiguous}, questions ${questions} (${(questions / GAMES).toFixed(2)}/game), wrong results ${mismatches}`);
}

const random = prng(SEED);
const line = randomGame(PLIES, random);
const built = corruptedSheet(line, 0.3, random);
const before = process.memoryUsage().heapUsed;
const start = process.hrtime.bigint();
const { questions } = confirmAll(built.sheet, (q) => line[q.index]);
const ms = Number(process.hrtime.bigint() - start) / 1e6;
const after = process.memoryUsage().heapUsed;
console.log(`102-ply, 30% corrupted (${built.corrupted} cells): confirmAll ${ms.toFixed(1)} ms, heap delta ${((after - before) / 1048576).toFixed(2)} MB, questions ${questions.length}`);
