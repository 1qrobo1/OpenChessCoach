'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Chess } = require('chess.js');
const ort = require('onnxruntime-node');
const { getGameLevelCalibration, interpolateGameLevel, replayPgn } = require('@openchesscoach/core');

const MAX_PLIES = 100;
const PIECE_PLANES = 12;
const PLANE_SIZE = 64;
const CLOCK_NORMALIZER = Object.freeze({ offset: 273, scale: 380 });
const DEFAULT_MODEL_PATH = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'),
  'OpenChessCoach',
  'ratingnet.onnx'
);

function identifyPlatform(headers = {}) {
  const site = String(headers.Site || '').toLowerCase();
  if (site.includes('chess.com')) return 'chess.com';
  if (site.includes('lichess.org')) return 'lichess';
  return null;
}

function parseClockSeconds(value) {
  const parts = String(value || '').trim().split(':');
  if (parts.length < 1 || parts.length > 3 || parts.some((part) => !/^\d+(?:\.\d+)?$/.test(part))) return null;
  const numbers = parts.map(Number);
  const seconds = numbers.length === 3
    ? numbers[0] * 3600 + numbers[1] * 60 + numbers[2]
    : numbers.length === 2 ? numbers[0] * 60 + numbers[1] : numbers[0];
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function parseInitialTimeControl(value) {
  const match = String(value || '').trim().match(/^(\d+)(?:\+(\d+))?$/);
  return match ? Number(match[1]) : null;
}

function extractClockMap(pgn) {
  const parser = new Chess();
  parser.loadPgn(String(pgn || ''));
  // getComments() yields one entry per ply in move order, so keep an ordered
  // per-ply record instead of keying by FEN (repeated positions would collide).
  const clocks = [];
  for (const entry of parser.getComments()) {
    const match = String(entry.comment || '').match(/\[%clk\s+([^\]]+)\]/i);
    if (!match) continue;
    const seconds = parseClockSeconds(match[1]);
    if (seconds !== null) clocks.push({ fen: entry.fen, clock: seconds });
  }
  return clocks;
}

function piecePlaneIndex(symbol) {
  const piece = symbol.toLowerCase();
  const type = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 }[piece];
  if (type === undefined) return null;
  return type + (symbol === piece ? 6 : 0);
}

function fillPositionPlanes(target, plyOffset, fen) {
  const placement = String(fen || '').split(' ')[0];
  const ranks = placement.split('/');
  if (ranks.length !== 8) throw new Error('Invalid position in PGN');
  for (let row = 0; row < 8; row += 1) {
    let file = 0;
    for (const symbol of ranks[row]) {
      if (/^[1-8]$/.test(symbol)) {
        file += Number(symbol);
        continue;
      }
      const plane = piecePlaneIndex(symbol);
      if (plane === null || file >= 8) throw new Error('Invalid position in PGN');
      target[plyOffset + plane * PLANE_SIZE + row * 8 + file] = 1;
      file += 1;
    }
    if (file !== 8) throw new Error('Invalid position in PGN');
  }
}

function prepareRatingNetInput(pgn) {
  let replay;
  let clocks;
  try {
    replay = replayPgn(pgn);
    clocks = extractClockMap(pgn);
  } catch (_error) {
    return { available: false, reason: 'The PGN could not be parsed for a rating estimate.' };
  }
  const platform = identifyPlatform(replay.headers);
  if (!platform) return { available: false, reason: 'Import this game from Chess.com or Lichess to estimate its level.' };
  const initialSeconds = parseInitialTimeControl(replay.headers.TimeControl);
  if (initialSeconds === null) return { available: false, reason: 'The PGN does not include a supported time control.' };
  if (initialSeconds < 600) return { available: false, reason: 'Estimates are available only for games with at least 10 minutes on the clock.' };
  if (!replay.records.length) return { available: false, reason: 'The PGN has no moves to estimate.' };
  const clockValues = replay.records.map((record, ply) => {
    const entry = clocks[ply];
    return entry && entry.fen === record.fen ? entry.clock : undefined;
  });
  if (clockValues.some((value) => value === undefined)) return { available: false, reason: 'The PGN does not include a clock annotation for every move.' };

  const length = Math.min(MAX_PLIES, replay.records.length);
  const positions = new Float32Array(MAX_PLIES * PIECE_PLANES * PLANE_SIZE);
  const normalizedClocks = new Float32Array(MAX_PLIES);
  for (let ply = 0; ply < length; ply += 1) {
    fillPositionPlanes(positions, ply * PIECE_PLANES * PLANE_SIZE, replay.records[ply].fen);
    normalizedClocks[ply] = (clockValues[ply] - CLOCK_NORMALIZER.offset) / CLOCK_NORMALIZER.scale;
  }
  return { available: true, platform, positions, clocks: normalizedClocks, length };
}

function createRatingEstimator({ modelPath = process.env.RATING_MODEL_PATH || DEFAULT_MODEL_PATH, runtime = ort, fileSystem = fs } = {}) {
  let sessionPromise;
  const hasModel = () => fileSystem.existsSync(modelPath);
  const getSession = () => {
    sessionPromise ||= runtime.InferenceSession.create(modelPath, { executionProviders: ['cpu'] })
      .catch((error) => {
        // Do not cache a rejected promise: retry the next call after the model is fixed.
        sessionPromise = undefined;
        throw error;
      });
    return sessionPromise;
  };

  async function estimate(pgn) {
    if (!hasModel()) return null;
    const prepared = prepareRatingNetInput(pgn);
    if (!prepared.available) return prepared;
    const calibration = getGameLevelCalibration(prepared.platform);
    if (!calibration) return { available: false, reason: 'No calibration is available for this platform.' };
    let positionsTensor;
    let clocksTensor;
    let lengthsTensor;
    let output;
    try {
      const session = await getSession();
      positionsTensor = new runtime.Tensor('float32', prepared.positions, [1, MAX_PLIES, PIECE_PLANES, 8, 8]);
      clocksTensor = new runtime.Tensor('float32', prepared.clocks, [1, MAX_PLIES]);
      lengthsTensor = new runtime.Tensor('int64', BigInt64Array.of(BigInt(prepared.length)), [1]);
      output = await session.run({
        positions: positionsTensor,
        clocks: clocksTensor,
        lengths: lengthsTensor
      });
      const outputs = output.ratings?.data;
      if (!outputs || outputs.length < 2) return { available: false, reason: 'The rating model returned no estimate.' };
      const rawLevel = (Number(outputs[0]) + Number(outputs[1])) / 2;
      const rating = Math.round(interpolateGameLevel(rawLevel, calibration));
      const intervalWidth = Number(calibration.metadata?.intervalWidths?.['80pct']);
      const margin = Number.isFinite(intervalWidth) ? Math.round(intervalWidth / 2) : 250;
      return {
        available: true,
        platform: prepared.platform,
        rating,
        range: { min: Math.max(100, rating - margin), max: Math.min(3000, rating + margin) },
        confidence: 0.8,
        intervalWidth: margin * 2
      };
    } catch (error) {
      const detail = String(error?.message || error).split(/\r?\n/)[0];
      return { available: false, reason: `The rating model could not be run: ${detail}` };
    } finally {
      try { positionsTensor?.dispose?.(); } catch (_err) { /* ignore */ }
      try { clocksTensor?.dispose?.(); } catch (_err) { /* ignore */ }
      try { lengthsTensor?.dispose?.(); } catch (_err) { /* ignore */ }
      if (output && typeof output === 'object') {
        for (const tensor of Object.values(output)) {
          try { tensor?.dispose?.(); } catch (_err) { /* ignore */ }
        }
      }
    }
  }

  return { estimate, hasModel, modelPath };
}

const defaultEstimator = createRatingEstimator();

module.exports = {
  CLOCK_NORMALIZER,
  DEFAULT_MODEL_PATH,
  MAX_PLIES,
  createRatingEstimator,
  identifyPlatform,
  parseClockSeconds,
  parseInitialTimeControl,
  prepareRatingNetInput,
  estimateGameLevel: defaultEstimator.estimate,
  hasRatingModel: defaultEstimator.hasModel
};
