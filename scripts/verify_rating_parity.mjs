#!/usr/bin/env node
/**
 * Verifies exact floating-point parity (< 1e-5) between Python's
 * fit_accuracy_and_rating.py and pure-JS packages/chess-core/src/rating/index.js
 * across all 38 Official Chess.com sides (Standard + Fast = 76 fixtures) and
 * 100 sampled PubAPI games (200 fixtures).
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { computeGameAccuracy, computeGameRating } = require('../packages/chess-core/src/rating/index.js');

const FIXTURES_PATH = '/tmp/ml_eval/rating_parity_fixtures.json';
const TOLERANCE = 1e-5;

const data = JSON.parse(fs.readFileSync(FIXTURES_PATH, 'utf8'));

function checkSuite(name, fixtures) {
  let maxAccDiff = 0;
  let maxGrRawDiff = 0;
  let maxGrRndDiff = 0;
  let worstAccId = '';
  let worstGrId = '';

  for (const fx of fixtures) {
    const jsAcc = computeGameAccuracy(fx.plies, fx.color, {
      playerElo: fx.playerElo,
      fastMode: Boolean(fx.fastMode),
      round: false,
    });
    const jsGrRaw = computeGameRating(
      {
        accuracy: jsAcc,
        playerElo: fx.playerElo,
        opponentElo: fx.opponentElo,
        result: fx.result,
        color: fx.color,
        timeClass: fx.timeClass,
      },
      { round: false }
    );
    const jsGrRnd = computeGameRating(
      {
        accuracy: jsAcc,
        playerElo: fx.playerElo,
        opponentElo: fx.opponentElo,
        result: fx.result,
        color: fx.color,
        timeClass: fx.timeClass,
      },
      { round: true }
    );

    const accDiff = Math.abs(jsAcc - fx.pyAccuracy);
    const grRawDiff = Math.abs(jsGrRaw - fx.pyGameRatingRaw);
    const grRndDiff = Math.abs(jsGrRnd - fx.pyGameRating);

    if (accDiff > maxAccDiff) {
      maxAccDiff = accDiff;
      worstAccId = fx.id;
    }
    if (grRawDiff > maxGrRawDiff) {
      maxGrRawDiff = grRawDiff;
      worstGrId = fx.id;
    }
    if (grRndDiff > maxGrRndDiff) {
      maxGrRndDiff = grRndDiff;
    }
  }

  console.log(
    `[parity:${name}] n=${fixtures.length} | max_acc_diff=${maxAccDiff.toExponential(3)} (${worstAccId || 'ok'}) | `
    + `max_gr_raw_diff=${maxGrRawDiff.toExponential(3)} (${worstGrId || 'ok'}) | max_gr_rnd_diff=${maxGrRndDiff}`
  );

  if (maxAccDiff >= TOLERANCE || maxGrRawDiff >= TOLERANCE || maxGrRndDiff > 0) {
    throw new Error(
      `Parity check failed for ${name}: maxAccDiff=${maxAccDiff}, maxGrRawDiff=${maxGrRawDiff}, maxGrRndDiff=${maxGrRndDiff}`
    );
  }
}

checkSuite('official19-std-and-fast', data.official);
checkSuite('pubapi-100games', data.pubapi);
console.log('[parity] ALL CHECKS PASSED (< 1e-5)');
