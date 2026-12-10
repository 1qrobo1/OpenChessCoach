const ratingParams = require('./rating_params.json');

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function parseFiniteRating(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function eloExpectedPoints(cp, elo = 1200, params = ratingParams.accuracy) {
  const kBase = Number(params?.kBase ?? ratingParams.accuracy.kBase);
  const alpha = Number(params?.alpha ?? ratingParams.accuracy.alpha);
  const r = clamp(parseFiniteRating(elo, 1200), 400, 2800);
  const k = kBase * ((r / 2300) ** alpha);
  const x = clamp(k * Number(cp || 0), -40, 40);
  return 1 / (1 + Math.exp(-x));
}

function rollingStd(values, windowSize = 4) {
  const out = new Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const start = Math.max(0, i - windowSize + 1);
    const m = i - start + 1;
    if (m < 2) {
      out[i] = 0;
    } else {
      let sum = 0;
      for (let j = start; j <= i; j += 1) sum += values[j];
      const mean = sum / m;
      let varSum = 0;
      for (let j = start; j <= i; j += 1) {
        const diff = values[j] - mean;
        varSum += diff * diff;
      }
      out[i] = Math.sqrt(varSum / m);
    }
  }
  return out;
}

function baselineAccuracy(playerElo = 1200, timeClass = 'rapid', baseline = ratingParams.baseline) {
  const b = baseline || ratingParams.baseline;
  const r = clamp(parseFiniteRating(playerElo, 1200), Number(b.eloMin ?? 400), Number(b.eloMax ?? 2800));
  const z = (r - Number(b.eloCenter ?? 1500)) / Number(b.eloScale ?? 1000);
  const [c0, c1, c2, c3] = b.poly;
  const tc = String(timeClass || 'rapid').toLowerCase();
  const tcCfg = b.timeClassOffsets?.[tc] || b.timeClassOffsets?.rapid || { offset: 0, slope: 0 };
  const val = c0 + c1 * z + c2 * z * z + c3 * z * z * z + Number(tcCfg.offset || 0) + Number(tcCfg.slope || 0) * z;
  return clamp(val, 20, 99);
}

function extractPlyInfo(record) {
  const beforeCp = Number(record?.classification?.beforeCp ?? record?.beforeCp);
  const afterCp = Number(record?.classification?.afterCp ?? record?.afterCp);
  if (!Number.isFinite(beforeCp) || !Number.isFinite(afterCp)) return null;

  const isTop = Boolean(
    record?.isTop === true
    || (record?.uci && record?.classification?.bestMoveUci && record.uci === record.classification.bestMoveUci)
    || (record?.uci && record?.engineBefore?.bestMoveUci && record.uci === record.engineBefore.bestMoveUci)
  );
  const isBook = Boolean(
    record?.isBook === true
    || record?.classification?.type === 'book'
    || record?.classification?.label === 'book'
    || record?.classification?.isBook === true
  );
  return {
    color: record.color,
    beforeCp,
    afterCp,
    isTop,
    isBook
  };
}

function inferEloFromRecords(records, color) {
  if (!Array.isArray(records)) return 1200;
  for (const r of records) {
    if (r?.color !== color) continue;
    const candidate = r?.playerElo ?? r?.classification?.playerElo ?? r?.classification?.elo ?? r?.elo;
    const parsed = parseFiniteRating(candidate, NaN);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 1200;
}

/**
 * Compute PubAPI-calibrated Elo-scaled CAPS2-GeoVol game accuracy for one side.
 * Accepts either normalized parity plies or OpenChessCoach review records.
 */
function computeGameAccuracy(records, color, options = {}) {
  if (!Array.isArray(records) || (color !== 'w' && color !== 'b')) return 100;
  const params = options?.params || ratingParams.accuracy;
  const fastMode = Boolean(options?.fastMode);
  const rounded = options?.round !== false;

  const elo = parseFiniteRating(options?.playerElo, inferEloFromRecords(records, color));
  const r = clamp(elo, 400, 2800);

  const kBase = Number(params.kBase);
  const alphaK = Number(params.alpha);
  const d0 = Number(params.d0);
  const sigma0 = Number(params.sigma);
  const alphaS = Number(params.sigmaAlpha ?? 0);
  const gamma = Number(params.gamma);
  const geoEps = Number(params.geoEps);
  const wVol = Number(params.wVol);
  const volFloor = Number(params.volFloor);
  const volWindow = Math.max(1, Number(params.volWindow ?? 4));
  const mateDropFloor = Number(params.mateDropFloor ?? 0.08);
  const includeBookAs100 = params.includeBookAs100 !== false;

  const sigma = Math.max(0.005, sigma0 * ((r / 2300) ** alphaS));
  const sign = color === 'w' ? 1 : -1;

  const plies = [];
  for (const rec of records) {
    const info = extractPlyInfo(rec);
    if (info) plies.push(info);
  }
  if (!plies.length) return 100;

  const epSeries = plies.map((p) => eloExpectedPoints(p.beforeCp, r, { kBase, alpha: alphaK }));
  epSeries.push(eloExpectedPoints(plies[plies.length - 1].afterCp, r, { kBase, alpha: alphaK }));
  const volSeries = rollingStd(epSeries, volWindow);

  const moveAccs = [];
  const weights = [];

  for (let idx = 0; idx < plies.length; idx += 1) {
    const p = plies[idx];
    if (p.color !== color) continue;
    if (p.isBook && !includeBookAs100) continue;

    const w = Math.max(volFloor, idx + 1 < volSeries.length ? volSeries[idx + 1] : volFloor);
    let mAcc;
    if (p.isBook || p.isTop) {
      mAcc = 100;
    } else {
      const beforeCp = p.beforeCp * sign;
      const afterCp = p.afterCp * sign;
      const epBefore = eloExpectedPoints(beforeCp, r, { kBase, alpha: alphaK });
      const epAfter = eloExpectedPoints(afterCp, r, { kBase, alpha: alphaK });
      let deltaEp = Math.max(0, epBefore - epAfter);
      if (beforeCp >= 9000 && afterCp < 9000) {
        deltaEp = Math.max(deltaEp, mateDropFloor);
      }
      if (deltaEp <= d0) {
        mAcc = 100;
      } else {
        mAcc = 100 * Math.exp(-(((deltaEp - d0) / sigma) ** gamma));
      }
      mAcc = clamp(mAcc, 0, 100);
    }

    moveAccs.push(mAcc);
    weights.push(w);
  }

  if (!moveAccs.length) return 100;

  let wSum = 0;
  let weightedAccSum = 0;
  let logSum = 0;
  for (let i = 0; i < moveAccs.length; i += 1) {
    const a = moveAccs[i];
    const w = weights[i];
    wSum += w;
    weightedAccSum += a * w;
    logSum += Math.log(Math.max(geoEps, a + geoEps));
  }

  const volMean = wSum > 0 ? weightedAccSum / wSum : moveAccs.reduce((s, a) => s + a, 0) / moveAccs.length;
  const geoMean = Math.exp(logSum / moveAccs.length) - geoEps;

  let raw = wVol * volMean + (1 - wVol) * geoMean;
  if (fastMode && params.fastModeAdjustment) {
    raw = raw * Number(params.fastModeAdjustment.scale ?? 1) + Number(params.fastModeAdjustment.bias ?? 0);
  }

  const clamped = clamp(raw, 0, 100);
  return rounded ? Number(clamped.toFixed(1)) : clamped;
}

function resultForSide(result, color) {
  if (typeof result === 'number' && Number.isFinite(result)) {
    return clamp(result, -1, 1);
  }
  const r = String(result || '').trim();
  if (r === '1-0') return color === 'w' ? 1 : -1;
  if (r === '0-1') return color === 'b' ? 1 : -1;
  return 0;
}

/**
 * Compute PubAPI-anchored sigmoidal single-game Performance Rating (rounded to 50 by default).
 */
function computeGameRating(
  { accuracy, playerElo, opponentElo, result, color, timeClass = 'rapid' },
  options = {}
) {
  const baseline = options?.baseline || ratingParams.baseline;
  const gr = options?.gameRating || ratingParams.gameRating;
  const rounded = options?.round !== false;

  const rP = parseFiniteRating(playerElo, 1200);
  const rO = parseFiniteRating(opponentElo, rP);
  const acc = Number.isFinite(Number(accuracy)) ? Number(accuracy) : 70;
  const mu = baselineAccuracy(rP, timeClass, baseline);
  const accDiff = acc - mu;
  const oppDiff = rO - rP;
  const resNum = resultForSide(result, color);

  const amp = Number(gr.amp);
  const accShift = Number(gr.accShift);
  const accScale = Math.max(1, Number(gr.accScale));
  let pred = rP
    + Number(gr.beta0)
    + amp * Math.tanh((accDiff - accShift) / accScale)
    + Number(gr.betaOpp) * oppDiff
    + Number(gr.betaRes) * resNum;

  const clampDelta = Number(gr.clampDelta ?? 850);
  pred = clamp(pred, rP - clampDelta, rP + clampDelta);
  pred = clamp(pred, Number(gr.minRating ?? 100), Number(gr.maxRating ?? 3500));

  if (!rounded) return pred;
  const step = Number(gr.roundStep ?? 50);
  return Math.round(pred / step) * step;
}

module.exports = {
  eloExpectedPoints,
  baselineAccuracy,
  computeGameAccuracy,
  computeGameRating,
  RATING_PARAMS: ratingParams
};
