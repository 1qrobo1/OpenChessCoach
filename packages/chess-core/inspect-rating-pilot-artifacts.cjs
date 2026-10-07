const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const directory = path.join(__dirname, 'data');
const candidates = fs.readdirSync(directory).filter((name) => /rating|reference|accuracy|chess/i.test(name));
console.log(`Candidates: ${candidates.join(', ')}`);

(async () => {
  for (const name of candidates.filter((entry) => /reference|result/i.test(entry))) {
    const file = path.join(directory, name);
    const stat = fs.statSync(file);
    if (!stat.isFile()) continue;
    console.log(`\n${name} (${stat.size} bytes)`);
    if (name.endsWith('.jsonl')) {
      const input = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
      let count = 0;
      for await (const line of input) {
        if (!line.trim()) continue;
        console.log(line.slice(0, 900));
        if (++count === 2) break;
      }
      input.close();
    } else if (name.endsWith('.json')) {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      console.log(JSON.stringify({ keys: Object.keys(value), referenceValidation: value.referenceValidation?.map((item) => ({
        game: item.game,
        gameId: item.gameId,
        white: item.white && { name: item.white.name, actualRating: item.white.actualRating, chessComEstimate: item.white.chessComEstimate, phaseAdjustedAverageCpl: item.white.phaseAdjustedAverageCpl, estimatedRating: item.white.estimatedRating },
        black: item.black && { name: item.black.name, actualRating: item.black.actualRating, chessComEstimate: item.black.chessComEstimate, phaseAdjustedAverageCpl: item.black.phaseAdjustedAverageCpl, estimatedRating: item.black.estimatedRating }
      })) }, null, 2).slice(0, 3000));
    }
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
