const fs = require('node:fs');
const readline = require('node:readline');

const file = process.argv[2] || 'packages/chess-core/data/rating-pilot-rapid-2400-per-move-results.jsonl';
const selectedGames = 2400;
const latestByGame = new Map();

function getErrorMessage(row) {
  const error = row.error ?? row.errorType ?? 'Unknown error';
  return String(typeof error === 'object' ? error.message ?? JSON.stringify(error) : error);
}

function classify(message) {
  if (/engine.{0,40}initialization timeout/i.test(message)) return 'Engine initialization timeout';
  if (/engine.{0,40}timeout|timeout.{0,40}engine/i.test(message)) return 'Engine timeout';
  if (/engine.{0,40}exited|engine process.{0,40}exit/i.test(message)) return 'Engine exited';
  if (/playable moves|no-playable-moves/i.test(message)) return 'No playable moves';
  if (/comment.{0,50}(?:pars|invalid|malformed)|(?:pars|invalid|malformed).{0,50}comment/i.test(message)) return 'Comment parsing';
  if (/malformed.{0,30}pgn|invalid.{0,30}pgn|pgn.{0,30}(?:malformed|invalid)/i.test(message)) return 'Malformed PGN';
  const firstLine = message.split(/\r?\n/, 1)[0].trim();
  return `Other: ${firstLine.slice(0, 120) || 'Unknown error'}`;
}

(async () => {
  const input = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });

  for await (const line of input) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.gameId) latestByGame.set(row.gameId, row);
  }

  const latest = [...latestByGame.values()];
  const failures = latest.filter(row => row.status === 'failed');
  const completed = latest.filter(row => row.status === 'completed').length;
  const groups = new Map();

  for (const row of failures) {
    const message = getErrorMessage(row);
    const type = classify(message);
    if (!groups.has(type)) groups.set(type, { count: 0, ratingBands: {}, games: [], examples: [] });
    const group = groups.get(type);
    const band = row.ratingBand ?? 'unknown';
    group.count++;
    group.ratingBands[band] = (group.ratingBands[band] || 0) + 1;
    group.games.push({ gameId: row.gameId, ratingBand: band });
    if (group.examples.length < 2 && !group.examples.includes(message)) {
      group.examples.push(message.slice(0, 240));
    }
  }

  for (const group of groups.values()) {
    group.games.sort((a, b) => a.ratingBand.localeCompare(b.ratingBand) || a.gameId.localeCompare(b.gameId));
  }

  console.log(JSON.stringify({
    selectedGames,
    latestGamesInResults: latest.length,
    completedGames: completed,
    failedGames: failures.length,
    notYetCompletedOrFailed: Math.max(0, selectedGames - completed - failures.length),
    failuresByType: Object.fromEntries(groups)
  }, null, 2));
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
