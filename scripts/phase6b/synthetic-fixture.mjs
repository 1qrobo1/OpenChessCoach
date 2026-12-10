#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { sha256Text, stableJson } from './harness.mjs';

const require = createRequire(import.meta.url);
const { Chess } = require('chess.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BANDS = [
  { name: '<800', rating: 700 }, { name: '800-1199', rating: 1000 },
  { name: '1200-1599', rating: 1400 }, { name: '1600-1999', rating: 1800 },
  { name: '2000+', rating: 2200 }
];
const TIMES = ['bullet', 'blitz', 'rapid', 'classical'];
const TIMECONTROLS = { bullet: '60+0', blitz: '300+0', rapid: '600+0', classical: '1800+0' };
const RESULTS = ['1-0', '0-1', '1/2-1/2'];
const ECOS = Array.from({ length: 100 }, (_, index) => `${String.fromCharCode(65 + (index % 5))}${String(Math.floor(index / 5)).padStart(2, '0')}`);

function makeGame(index, seed, positive) {
  const random = rng(seed + index * 7919);
  const board = new Chess();
  const moves = [];
  const plies = 8;
  for (let ply = 0; ply < plies; ply += 1) {
    const legal = board.moves({ verbose: true });
    if (!legal.length) break;
    const move = legal[Math.floor(random() * legal.length)];
    board.move(move);
    moves.push(move);
  }
  const pgnMoves = [];
  for (let index2 = 0; index2 < moves.length; index2 += 1) {
    if (index2 % 2 === 0) pgnMoves.push(`${index2 / 2 + 1}.`);
    pgnMoves.push(moves[index2].san);
  }
  const pgn = `[Event "Synthetic Phase 6B"]\n[Site "synthetic://phase6b"]\n[Date "2026.01.01"]\n[Round "1"]\n[White "Synthetic"]\n[Black "Synthetic"]\n[Result "*"]\n[ECO "${ECOS[index % ECOS.length]}"]\n\n${pgnMoves.join(' ')} *`;
  const replay = new Chess();
  const engine = {};
  for (let ply = 0; ply < moves.length; ply += 1) {
    const fen = replay.fen();
    const legal = replay.moves({ verbose: true });
    const played = moves[ply];
    const alternatives = legal.filter((move) => move.lan !== played.lan).slice(0, 3).map((move) => ({ bestMoveUci: move.lan, rawCp: 15 }));
    engine[String(ply + 1)] = {
      before: { rawCp: 20, bestMoveUci: played.lan, alternatives },
      after: { rawCp: 20 }
    };
    replay.move(played);
  }
  const records = [];
  const replay2 = new Chess();
  for (let ply = 0; ply < moves.length; ply += 1) {
    const prevFen = replay2.fen();
    const move = replay2.move(moves[ply]);
    records.push({ ply: ply + 1, uci: move.lan, san: move.san, fenBefore: prevFen, fenAfter: replay2.fen(), sideToMove: prevFen.split(/\s+/)[1] });
  }
  const whiteBand = BANDS[index % BANDS.length];
  const blackBand = BANDS[(index + 2) % BANDS.length];
  const timeClass = TIMES[index % TIMES.length];
  const result = RESULTS[index % RESULTS.length];
  const month = String((index % 12) + 1).padStart(2, '0');
  const whiteHash = sha256Text(`synthetic-white-${index}`);
  const blackHash = sha256Text(`synthetic-black-${index}`);
  const observations = [1, 2, 3].map((number) => ({
    observationId: `syn-${index}-obs-${number}`,
    observationNumber: number,
    reviewId: `syn-${index}-review-${number}`,
    reviewTimestamp: `2026-02-${String((index % 20) + 1).padStart(2, '0')}T12:00:00.000Z`,
    labelSource: 'chessigma',
    labels: records.map((record, ply) => ({
      ply: record.ply,
      uci: record.uci,
      san: record.san,
      fenBefore: record.fenBefore,
      fenAfter: record.fenAfter,
      sideToMove: record.sideToMove,
      chessigmaLabel: positive && ply === 0 ? 'brilliant' : 'best',
      labelSource: 'chessigma',
      rawLabelRecordSha256: sha256Text(`syn-${index}-${ply}-${number}`)
    }))
  }));
  return {
    gameId: `synthetic-${index}`,
    sourcePlatform: 'synthetic',
    sourceGameId: `syn-source-${index}`,
    sourceUrl: `synthetic://phase6b/${index}`,
    accessBasis: 'deterministic synthetic fixture; not collected data',
    whiteUsernameHash: whiteHash,
    blackUsernameHash: blackHash,
    whiteRating: whiteBand.rating,
    blackRating: blackBand.rating,
    timeClass,
    timeControl: TIMECONTROLS[timeClass],
    rated: true,
    gameDate: `2026-${month}-01`,
    result,
    termination: 'normal',
    eco: ECOS[index % ECOS.length],
    pgn,
    engine,
    observations
  };
}

export function createSyntheticDataset({ primary = 2000, pilot = 200, development = 100, replication = 1000, seed = 20261110 } = {}) {
  const total = primary + pilot + development + replication;
  const games = Array.from({ length: total }, (_, index) => makeGame(index, seed, index % 10 === 0));
  const take = (start, count) => games.slice(start, start + count);
  return {
    schemaVersion: 'phase6b.dataset.v1',
    datasetId: `synthetic-phase6b-${seed}`,
    synthetic: true,
    splitSeed: `synthetic-phase6b-seed-${seed}`,
    source: { platform: 'synthetic', accessBasis: 'deterministic fixture', collected: false },
    phase6aIndex: {
      provided: true,
      synthetic: true,
      source: 'synthetic-empty-index',
      pgnSha256: [],
      moveSequenceSha256: [],
      first20Uci: [],
      identityKeys: [],
      sourceGameIds: [],
      allFen4: [],
      postOpeningFen4: []
    },
    sets: {
      pilot: take(0, pilot),
      development: take(pilot, development),
      primary: take(pilot + development, primary),
      replication: take(pilot + development + primary, replication)
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const outIndex = process.argv.indexOf('--out');
  const out = outIndex >= 0 ? process.argv[outIndex + 1] : path.join(HERE, '..', '..', 'benchmarks', 'phase6b-harness', 'synthetic-dataset.json');
  const numberArg = (name, fallback) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? Number(process.argv[index + 1]) : fallback;
  };
  const primary = numberArg('--primary', 2000);
  const pilot = numberArg('--pilot', 200);
  const development = numberArg('--development', 100);
  const replication = numberArg('--replication', 1000);
  const dataset = createSyntheticDataset({ primary, pilot, development, replication });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, stableJson(dataset), { encoding: 'utf8', flag: 'w' });
  console.log(JSON.stringify({ out: path.resolve(out), primary: dataset.sets.primary.length, total: Object.values(dataset.sets).reduce((sum, value) => sum + value.length, 0) }, null, 2));
}
