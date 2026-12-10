// Seeded synthetic games and corruption for S3 measurements and fuzz tests.
// No real names, photos or external data: every game is generated from a seed.
const { Chess } = require('chess.js');

// mulberry32: small deterministic PRNG so every run with the same seed matches.
function prng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Plays `plies` random legal moves and returns the true SAN line.
function randomGame(plies, random) {
  const game = new Chess();
  const line = [];
  while (line.length < plies) {
    const moves = game.moves();
    if (moves.length === 0) break;
    const san = moves[Math.floor(random() * moves.length)];
    game.move(san);
    line.push(san);
  }
  return line;
}

// Builds a sheet for `line`. Each corrupted cell gets a misread that is also
// listed as a candidate before the true move. A misread that is legal makes the
// cell ambiguous; an illegal misread is settled by the rules without a question.
function corruptedSheet(line, rate, random) {
  const game = new Chess();
  let corrupted = 0;
  let ambiguous = 0;
  const cells = line.map((san, index) => {
    const legal = game.moves();
    const isCorrupt = random() < rate;
    let readings = [{ san }];
    if (isCorrupt) {
      corrupted += 1;
      const pick = legal.length > 1 && random() < 0.5
        ? legal.filter((m) => m !== san)[Math.floor(random() * (legal.length - 1))]
        : `Zz${index}`;
      readings = [{ san: pick }, { san }];
      if (legal.includes(pick)) ambiguous += 1;
    }
    game.move(san);
    return { index, readings };
  });
  return { sheet: { startFen: null, cells }, corrupted, ambiguous };
}

module.exports = { prng, randomGame, corruptedSheet };
