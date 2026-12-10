const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const DATA_DIRECTORY = path.join(__dirname, 'data');
const INPUT_CANDIDATES = [
  'rating-pilot-rapid-2400-per-move-results.jsonl',
  'rating-pilot-rapid-2400-results.jsonl',
  'rating-pilot-rapid-2400-phase-results.jsonl',
  'rating-pilot-rapid-2400-per-move-phase-results.jsonl'
];
const REFERENCE_FILES = [
  'rating-pilot-rapid-300-phase-reference.json',
  'rating-pilot-rapid-300-phase-reference-progress.json',
  'rating-pilot-rapid-300-reference.json',
  'rating-pilot-rapid-300-reference-progress.json',
  'rating-pilot-rapid-2400-accuracy-reference.json'
];
const LOOKUP_FILE = path.join(DATA_DIRECTORY, 'rating-pilot-rapid-2400-phase-lookup.json');
const REFERENCES = [
  { game: 1, white: { name: 'fixture-player-one', rating: 1184, estimate: 1900 }, black: { name: 'Kalrav_OP', rating: 1161, estimate: 1250 } },
  { game: 2, white: { name: 'nityam19', rating: 1145, estimate: 1650 }, black: { name: 'fixture-player-one', rating: 1139, estimate: 1750 } },
  { game: 3, white: { name: 'fixture-player-one', rating: 1155, estimate: 450 }, black: { name: 'KBNAIDU', rating: 1152, estimate: 350 } },
  { game: 4, white: { name: 'fixture-player-one', rating: 1201, estimate: 1250 }, black: { name: 'Sarkogian2', rating: 1165, estimate: 500 } }
];

function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

async function readJsonThroughLines(file) {
  let text = '';
  const lines = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });
  for await (const line of lines) text += `${line}\n`;
  return JSON.parse(text);
}

async function streamPilot(file) {
  const sums = { n: 0, x: 0, y: 0, xy: 0, x2: 0, y2: 0 };
  const lines = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });

  for await (const line of lines) {
    if (!line.trim()) continue;
    const game = JSON.parse(line);
    if (game.status && game.status !== 'completed') continue;
    for (const color of ['white', 'black']) {
      const player = game[color];
      if (!player) continue;
      const x = numeric(player.phaseAdjustedAverageCpl);
      const y = numeric(player.rating);
      if (x === null || y === null) continue;
      sums.n += 1;
      sums.x += x;
      sums.y += y;
      sums.xy += x * y;
      sums.x2 += x * x;
      sums.y2 += y * y;
    }
  }
  return sums;
}

function matchingReference(white, black) {
  if (!white || !black || typeof white.name !== 'string' || typeof black.name !== 'string') return null;
  const w = white.name.toLowerCase();
  const b = black.name.toLowerCase();
  return REFERENCES.find((reference) => reference.white.name.toLowerCase() === w && reference.black.name.toLowerCase() === b) || null;
}

function updateReferenceObjects(value, cplByGame) {
  let changed = false;
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (!Array.isArray(node)) {
      const reference = matchingReference(node.white, node.black);
      if (reference) {
        for (const color of ['white', 'black']) {
          const target = reference[color];
          const stored = node[color];
          stored.actualRating = target.rating;
          stored.chessComEstimate = target.estimate;
          if (Object.prototype.hasOwnProperty.call(stored, 'rating')) stored.rating = target.rating;
          if (Object.prototype.hasOwnProperty.call(stored, 'estimate')) stored.estimate = target.estimate;
          const cpl = numeric(stored.phaseAdjustedAverageCpl);
          if (cpl !== null && cplByGame[reference.game]?.[color] == null) cplByGame[reference.game][color] = cpl;
        }
        changed = true;
      }
      for (const child of Object.values(node)) visit(child);
    } else {
      for (const child of node) visit(child);
    }
  }
  visit(value);
  return changed;
}

function inversePhaseCpl(cpl, knots) {
  if (cpl === null || !Number.isFinite(cpl) || !knots.length) return 'N/A';
  const points = knots.map((knot) => ({
    rating: numeric(knot.ratingMidpoint),
    cpl: numeric(knot.monotoneFitMeanCpl)
  })).filter((point) => point.rating !== null && point.cpl !== null);
  if (!points.length) return 'N/A';
  if (cpl > points[0].cpl) return '<800';
  if (cpl < points[points.length - 1].cpl) return '>2399';
  for (let index = 0; index < points.length - 1; index += 1) {
    const left = points[index];
    const right = points[index + 1];
    if (cpl > left.cpl || cpl < right.cpl) continue;
    if (left.cpl === right.cpl) {
      const plateau = points.filter((point) => point.cpl === cpl);
      return String(Math.round((plateau[0].rating + plateau[plateau.length - 1].rating) / 2));
    }
    const fraction = (left.cpl - cpl) / (left.cpl - right.cpl);
    return String(Math.round(left.rating + fraction * (right.rating - left.rating)));
  }
  const exact = points.find((point) => point.cpl === cpl);
  return exact ? String(Math.round(exact.rating)) : 'N/A';
}

function assessFloor(floor) {
  if (floor < 135) return 'below 150 Elo';
  if (floor > 165) return 'above 150 Elo';
  return 'near 150 Elo';
}

function printTable(cplByGame, knots) {
  const rows = REFERENCES.flatMap((reference) => ['white', 'black'].map((color) => {
    const player = reference[color];
    const lookup = inversePhaseCpl(cplByGame[reference.game][color], knots);
    const parsedLookup = Number(lookup);
    const within = Number.isFinite(parsedLookup) ? (Math.abs(parsedLookup - player.rating) <= 150 ? 'yes' : 'no') : 'no';
    return [
      `Game ${reference.game} ${player.name} (${color === 'white' ? 'White' : 'Black'})`,
      String(player.rating),
      String(player.estimate),
      lookup,
      within
    ];
  }));
  const headers = ['Player', 'Real Elo', 'Corrected chess.com', 'Phase-weighted lookup', 'Within ±150 of real?'];
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map((row) => row[index].length)));
  const format = (row) => `| ${row.map((cell, index) => cell.padEnd(widths[index])).join(' | ')} |`;
  console.log(format(headers));
  console.log(`|-${widths.map((width) => '-'.repeat(width)).join('-|-')}-|`);
  for (const row of rows) console.log(format(row));
}

async function main() {
  const inputFile = INPUT_CANDIDATES.map((name) => path.join(DATA_DIRECTORY, name)).find((file) => fs.existsSync(file));
  if (!inputFile) throw new Error('No known pilot results file exists');
  const sums = await streamPilot(inputFile);
  if (sums.n < 2) throw new Error('Insufficient valid phase-weighted CPL/rating observations');

  const covarianceNumerator = sums.xy - (sums.x * sums.y) / sums.n;
  const varianceXNumerator = sums.x2 - (sums.x * sums.x) / sums.n;
  const varianceYNumerator = sums.y2 - (sums.y * sums.y) / sums.n;
  const r = covarianceNumerator / Math.sqrt(varianceXNumerator * varianceYNumerator);
  const ratingSd = Math.sqrt(Math.max(0, varianceYNumerator / sums.n));
  const errorFloor = ratingSd * Math.sqrt(Math.max(0, 1 - r * r));

  const cplByGame = Object.fromEntries(REFERENCES.map(({ game }) => [game, { white: null, black: null }]));
  for (const name of REFERENCE_FILES) {
    const file = path.join(DATA_DIRECTORY, name);
    if (!fs.existsSync(file)) continue;
    const stored = await readJsonThroughLines(file);
    const changed = updateReferenceObjects(stored, cplByGame);
    if (changed) fs.writeFileSync(file, `${JSON.stringify(stored, null, 2)}\n`);
  }

  if (!fs.existsSync(LOOKUP_FILE)) throw new Error('Stored phase-weighted lookup JSON is missing');
  const lookup = await readJsonThroughLines(LOOKUP_FILE);
  const knots = Array.isArray(lookup.lookupKnots) ? lookup.lookupKnots : [];
  if (!knots.length) throw new Error('Stored phase-weighted lookup has no knots');

  console.log(`Pearson correlation (phase-weighted CPL vs rating): r = ${r.toFixed(4)} (n = ${sums.n})`);
  console.log(`Residual-SD/RMSE error floor: ${errorFloor.toFixed(1)} Elo; ${assessFloor(errorFloor)}.`);
  printTable(cplByGame, knots);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
