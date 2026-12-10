const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const { Chess } = require('chess.js');
const {
  replayPgn,
  OPENING_BOOK,
  CLASSIFICATION_PROFILES,
  classifyMoveWithProfile,
  classifySacrificeShape,
  estimateMaiaMoves,
  clampElo
} = require('@openchesscoach/core');
const {
  analyze, analyzeBatch, engineHealth, ensureEngineReady, startEngineHealthMonitor, shutdown, EngineError, ENGINE_ERROR_CODES
} = require('./engine');
const { reviewGame } = require('./review');
const { PERSONAS, BotRequestError, selectBotMove } = require('./bot');
const { configuredOriginsFromEnv, isAllowedOrigin, originOf } = require('./origin');
const { createReportCardRouter } = require('./report/routes');
const { collectExportFiles, streamZipArchive, buildArchiveFilename } = require('./codebase-export');
const {
  fetchLiveGmGames,
  fetchOnlineDatasetPuzzles,
  fetchTitledGmDirectory,
  filterEcoEntries,
  getCachedPuzzles,
  getDatabaseStats,
  loadEcoOpeningDatabase,
  normalizePuzzleTheme,
  queryOfflinePuzzles,
  setCachedPuzzles
} = require('./training-databases');
const {
  FEN_IN_TEXT_RE,
  TOOL_LABELS,
  executeCoachTool,
  runToolCallingCoach,
  summarizeToolResult,
  validateCoachEndpointUrl
} = require('./coach-tools');

const configuredPort = Number(process.env.PORT || process.env.API_PORT || 5000);
const port = Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : 5000;
const configuredOrigins = configuredOriginsFromEnv(process.env);

const app = express();
// Environment: ALLOWED_ORIGINS is a comma-separated CORS allowlist.
//   PORT (default 5000, or 3000 via npm run dev/start) is the listen port;
//   a busy port fails loudly instead of silently moving.
//   Localhost development ports and same-origin hosted requests are accepted;
//   foreign third-party origins are rejected on /api routes.
function forwardedHeaderHost(req) {
  const forwarded = String(req.headers.forwarded || '');
  const match = forwarded.match(/(?:^|[;,\s])host="?([^";,\s]+)"?/i);
  return match ? match[1].trim().toLowerCase() : '';
}

function isSameHostOrigin(req, origin) {
  if (!origin) return false;
  let originHost;
  try { originHost = new URL(String(origin)).host.toLowerCase(); } catch (_error) { return false; }
  const candidates = [
    String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase(),
    forwardedHeaderHost(req),
    String(req.headers.host || '').split(',')[0].trim().toLowerCase()
  ].filter(Boolean);
  return Boolean(originHost && candidates.includes(originHost));
}

function isSameOriginFetch(req, origin) {
  if (!originOf(origin)) return false;
  return String(req.headers['sec-fetch-site'] || '').trim().toLowerCase() === 'same-origin';
}

function isApiPath(req) {
  return req.path === '/api' || req.path.startsWith('/api/');
}

function isRequestOriginAllowed(req, origin) {
  if (!origin) return true;
  return isAllowedOrigin(origin, configuredOrigins)
    || isSameHostOrigin(req, origin)
    || isSameOriginFetch(req, origin);
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!origin) return next();
  // Never block static frontend assets (e.g. Vite crossorigin module scripts/CSS)
  // on non-API GET/HEAD requests; the origin gate protects /api/* endpoints.
  if (!isApiPath(req) && (req.method === 'GET' || req.method === 'HEAD')) return next();
  if (isRequestOriginAllowed(req, origin)) return next();
  return res.status(403).json({
    error: 'This origin is not allowed.',
    origin,
    hint: 'Open the app at http://127.0.0.1:<port> or http://localhost:<port>; local loopback dev origins are allowed.'
  });
});
app.use(cors((req, callback) => {
  const origin = req.headers.origin;
  if (!origin) return callback(null, { origin: true });
  if (!isApiPath(req) && (req.method === 'GET' || req.method === 'HEAD')) return callback(null, { origin: true });
  if (isRequestOriginAllowed(req, origin)) return callback(null, { origin: true });
  return callback(null, { origin: false });
}));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '8kb' }));
app.use(createReportCardRouter());

function isValidFen(fen) {
  if (typeof fen !== 'string' || !fen.trim() || fen.length > 120) return false;
  try { new Chess(fen); return true; } catch (_error) { return false; }
}

// Input caps: PGNs are ~4.5 KB per 40-move game; 512 KB covers ~100 long games.
const MAX_PGN_CHARS = 512 * 1024;
const MAX_IMPORTED_GAMES = 50;
// Puzzles generated from reviewed records can be far larger than a PGN; cap the
// serialized record payload on the same 512 KB ceiling as PGN imports.
const MAX_RECORDS_CHARS = 512 * 1024;
// Per-request ceiling for bot moves (30 s by default; override for tests).
const BOT_REQUEST_DEADLINE_MS = Number(process.env.BOT_REQUEST_DEADLINE_MS || 30000);
function botDeadlineMs() {
  return Number.isFinite(BOT_REQUEST_DEADLINE_MS) && BOT_REQUEST_DEADLINE_MS > 0 ? BOT_REQUEST_DEADLINE_MS : 30000;
}

const ENGINE_ERROR_STATUS = Object.freeze({
  [ENGINE_ERROR_CODES.INVALID_FEN]: 400,
  [ENGINE_ERROR_CODES.ABORTED]: 499,
  [ENGINE_ERROR_CODES.ENGINE_TIMEOUT]: 504,
  [ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE]: 503,
  [ENGINE_ERROR_CODES.ENGINE_NO_EVAL]: 502
});
function engineErrorStatus(error, fallback = 503) {
  if (error instanceof EngineError) return ENGINE_ERROR_STATUS[error.code] || fallback;
  return fallback;
}

class UpstreamError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UpstreamError';
  }
}

// Upstream failures surface the HTTP status for an HTML error page and the
// upstream message only when the body is JSON; malformed bodies are reported
// as a non-JSON response rather than leaking a parser error.
async function readJsonResponse(response, label) {
  const text = await response.text();
  let data;
  let parsed = false;
  try { data = text ? JSON.parse(text) : {}; parsed = true; } catch (_error) { parsed = false; }
  if (!response.ok) {
    const detail = parsed && typeof data?.error === 'string' ? `: ${data.error}` : parsed && data?.error?.message ? `: ${data.error.message}` : '';
    throw new UpstreamError(`${label} returned HTTP ${response.status}${detail}`);
  }
  if (!parsed) throw new UpstreamError(`${label} returned a non-JSON response`);
  return data;
}

// Coach review records are rendered into replies; malformed records would print
// "undefined" to the user, so they are rejected up front instead.
function reviewRecordsProblem(review) {
  if (review === undefined || review === null) return null;
  if (typeof review !== 'object' || Array.isArray(review)) return 'review must be an object';
  if (review.records === undefined) return null;
  if (!Array.isArray(review.records)) return 'review.records must be an array';
  for (let index = 0; index < review.records.length; index += 1) {
    const record = review.records[index];
    if (!record || typeof record !== 'object' || Array.isArray(record)) return `review.records[${index}] must be an object`;
    if (typeof record.san !== 'string' || !record.san.trim()) return `review.records[${index}].san must be a move in SAN`;
    if (!Number.isInteger(Number(record.moveNumber)) || Number(record.moveNumber) < 1) return `review.records[${index}].moveNumber must be a positive integer`;
    if (!record.classification || typeof record.classification.type !== 'string' || !record.classification.type.trim()) {
      return `review.records[${index}].classification.type must be a classification name`;
    }
  }
  return null;
}
// Reads a streamed response body with a byte ceiling (ND-JSON imports can be large).
async function readCappedText(response, maxBytes = 5 * 1024 * 1024) {
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel(); throw new Error('The remote service returned too much data'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

app.get('/api/health', async (_req, res) => {
  const engine = await engineHealth();
  // An idle-retired engine and a worker that is starting on demand are both
  // healthy: health reports 200 with available:false until a worker is ready,
  // so polling clients show "warming" instead of a false 503 outage.
  // When Stockfish is not installed in a hosted preview, return 200 with
  // ok:false and full engine details so reverse proxies do not intercept 503
  // with a generic "Starting Server" error page.
  const usable = Boolean(engine.available || engine.lazyStart || engine.warmingUp);
  const status = usable || !engine.binaryExists ? 200 : 503;
  res.status(status).json({
    ok: usable,
    service: 'openchesscoach-api',
    engine,
    ...(usable ? {} : {
      error: engine.warmingUp ? 'Stockfish is warming up.' : engine.lastError || engine.lastProbeError || 'Stockfish is not ready.',
      hint: engine.warmingUp ? 'The first Stockfish worker is starting; this usually takes a few seconds.' : engine.hint || 'Check that Stockfish can start and run a depth-1 analysis.'
    })
  });
});
app.post('/api/analyze', async (req, res) => {
  const fen = req.body?.fen;
  if (!isValidFen(fen)) return res.status(400).json({ error: 'Invalid FEN' });
  const depth = Number(req.body.depth || 14);
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) return res.status(400).json({ error: 'depth must be an integer from 1 to 30' });
  const engine = await ensureEngineReady();
  if (!engine.available) return res.status(503).json({ error: `Stockfish is unavailable: ${engine.lastError || engine.lastProbeError || 'no ready worker'}`, hint: engine.hint, engine });
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const result = await analyze(fen, depth, undefined, controller.signal);
    if (!res.writableEnded) res.json(result);
  } catch (error) {
    if (res.writableEnded) return;
    res.status(engineErrorStatus(error)).json({ error: error.message || 'Stockfish analysis failed', hint: engine.hint || 'Stockfish restarts automatically; check /api/health or STOCKFISH_PATH if this repeats.', engine });
  }
});

function formatPvAsSan(fen, pvUci = [], maxPlies = 8) {
  if (!Array.isArray(pvUci) || !pvUci.length) return [];
  try {
    const board = new Chess(fen);
    const out = [];
    for (const uci of pvUci.slice(0, maxPlies)) {
      if (typeof uci !== 'string' || uci.length < 4) break;
      const move = board.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
      if (!move) break;
      out.push(move.san);
    }
    return out;
  } catch (_error) {
    return [];
  }
}

function formatLineScore(rawCp, mate) {
  if (mate !== undefined && mate !== null && Number.isFinite(Number(mate))) {
    const n = Number(mate);
    return n >= 0 ? `+M${Math.abs(n)}` : `-M${Math.abs(n)}`;
  }
  const cp = Number(rawCp || 0);
  return `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
}

app.post('/api/deep-analyze', async (req, res) => {
  const fen = req.body?.fen;
  if (!isValidFen(fen)) return res.status(400).json({ error: 'Invalid FEN' });
  const prevFen = req.body?.prevFen;
  const hasPrev = Boolean(prevFen && isValidFen(prevFen));
  const playedUci = typeof req.body?.playedUci === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(req.body.playedUci)
    ? req.body.playedUci
    : '';
  const requestedDepth = Number(req.body?.depth || 20);
  const depth = Number.isInteger(requestedDepth) ? Math.max(12, Math.min(24, requestedDepth)) : 20;
  const requestedMultiPv = Number(req.body?.multiPv || 3);
  const multiPv = Number.isInteger(requestedMultiPv) ? Math.max(1, Math.min(3, requestedMultiPv)) : 3;
  const classifierProfiles = ['none', ...Object.keys(CLASSIFICATION_PROFILES)];
  const classifierProfile = classifierProfiles.includes(req.body?.classifierProfile)
    ? req.body.classifierProfile
    : 'chesscom';

  const engine = await ensureEngineReady();
  if (!engine.available) {
    return res.status(503).json({
      error: `Stockfish is unavailable: ${engine.lastError || engine.lastProbeError || 'no ready worker'}`,
      hint: engine.hint,
      engine
    });
  }

  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });

  try {
    const tasks = [analyze(fen, depth, undefined, controller.signal, multiPv)];
    if (hasPrev && playedUci) {
      tasks.push(analyze(prevFen, depth, undefined, controller.signal, multiPv));
    }
    const [afterResult, beforeResult] = await Promise.all(tasks);

    const lines = (Array.isArray(afterResult.alternatives) && afterResult.alternatives.length
      ? afterResult.alternatives
      : [{ rank: 1, rawCp: afterResult.rawCp, bestMoveUci: afterResult.bestMoveUci, depth: afterResult.depth, pv: afterResult.pv || [afterResult.bestMoveUci] }]
    ).map((line, idx) => ({
      rank: line.rank || idx + 1,
      rawCp: line.rawCp,
      mate: line.mate,
      score: formatLineScore(line.rawCp, line.mate),
      depth: line.depth || afterResult.depth,
      bestMoveUci: line.bestMoveUci,
      pv: Array.isArray(line.pv) ? line.pv : (line.bestMoveUci ? [line.bestMoveUci] : []),
      pvSan: formatPvAsSan(fen, Array.isArray(line.pv) ? line.pv : [line.bestMoveUci], 8)
    }));

    let reclassification = null;
    let sacrificeShape = null;
    if (hasPrev && playedUci && beforeResult) {
      try {
        const prevBoard = new Chess(prevFen);
        const moved = prevBoard.move({
          from: playedUci.slice(0, 2),
          to: playedUci.slice(2, 4),
          ...(playedUci[4] ? { promotion: playedUci[4] } : {})
        });
        if (moved) {
          const parsedElo = Number(req.body?.playerElo);
          const record = {
            ply: Number(req.body?.ply || 1),
            moveNumber: Math.max(1, Math.ceil(Number(req.body?.ply || 1) / 2)),
            color: moved.color,
            san: req.body?.san || moved.san,
            uci: playedUci,
            captured: moved.captured,
            prevFen,
            fen: prevBoard.fen(),
            ...(Number.isFinite(parsedElo) && parsedElo > 0 ? { playerElo: Math.round(parsedElo) } : {})
          };
          const classified = classifyMoveWithProfile(record, 0, [record], beforeResult, afterResult, classifierProfile);
          const sac = classifySacrificeShape(record, afterResult, { minMovedPieceCp: 300 });
          reclassification = {
            type: classified.type,
            baseType: classified.baseType,
            cpl: classified.centipawnLoss,
            winDrop: classified.winDrop,
            ...(classified.ratingPolicy ? { ratingPolicy: classified.ratingPolicy } : {}),
            bestMoveUci: beforeResult.bestMoveUci,
            bestMoveSan: formatPvAsSan(prevFen, [beforeResult.bestMoveUci], 1)[0] || beforeResult.bestMoveUci,
            sharpness: classified.sharpness || null,
            multiPv: classified.multiPv || null,
            beforeLines: (beforeResult.alternatives || []).map((line, idx) => ({
              rank: line.rank || idx + 1,
              rawCp: line.rawCp,
              score: formatLineScore(line.rawCp, line.mate),
              bestMoveUci: line.bestMoveUci,
              pvSan: formatPvAsSan(prevFen, line.pv || [line.bestMoveUci], 6)
            }))
          };
          sacrificeShape = sac ? sac.shape : null;
        }
      } catch (_error) {
        // Keep base deep analysis even if reclassification context is malformed.
      }
    }

    res.json({
      fen,
      depth: afterResult.depth || depth,
      requestedDepth: depth,
      multiPv: lines.length,
      rawCp: afterResult.rawCp,
      score: afterResult.score,
      bestMove: afterResult.bestMove,
      bestMoveUci: afterResult.bestMoveUci,
      pv: afterResult.pv || lines[0]?.pv || [],
      pvSan: lines[0]?.pvSan || [],
      lines,
      reclassification,
      sacrificeShape,
      engineName: afterResult.engineName
    });
  } catch (error) {
    if (res.writableEnded) return;
    res.status(engineErrorStatus(error)).json({
      error: error.message || 'Deep Stockfish analysis failed',
      hint: engine.hint || 'Stockfish restarts automatically; check /api/health if this repeats.',
      engine
    });
  }
});

// Maia Elo-conditioned human move comparison. Combines Lichess Explorer rated
// bracket frequencies (when reachable within 2.2s) with chess-core's calibrated
// Elo-conditioned human move distribution and Stockfish MultiPV lines.
const MAIA_EXPLORER_CACHE = new Map();
const MAIA_EXPLORER_CACHE_LIMIT = 240;

async function fetchLichessHumanExplorer(fen, eloBand, parentSignal) {
  const cacheKey = `${eloBand}|${fen}`;
  if (MAIA_EXPLORER_CACHE.has(cacheKey)) {
    const cached = MAIA_EXPLORER_CACHE.get(cacheKey);
    MAIA_EXPLORER_CACHE.delete(cacheKey);
    MAIA_EXPLORER_CACHE.set(cacheKey, cached);
    return cached;
  }
  if (parentSignal?.aborted) return [];
  const lichessRating = eloBand <= 1100 ? '1000,1200'
    : eloBand <= 1300 ? '1200,1400'
      : eloBand <= 1500 ? '1400,1600'
        : eloBand <= 1700 ? '1600,1800'
          : '1800,2000';
  const url = `https://explorer.lichess.ovh/lichess?variant=standard&speeds=rapid,blitz,classical&ratings=${lichessRating}&fen=${encodeURIComponent(fen)}&moves=6`;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 2200);
  timer.unref?.();
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'OpenChessCoach/1.0 (Maia human-move comparison)' },
      signal: controller.signal
    });
    if (!response.ok) return [];
    const data = await response.json();
    const moves = Array.isArray(data?.moves) ? data.moves : [];
    if (MAIA_EXPLORER_CACHE.has(cacheKey)) MAIA_EXPLORER_CACHE.delete(cacheKey);
    while (MAIA_EXPLORER_CACHE.size >= MAIA_EXPLORER_CACHE_LIMIT) {
      const oldestKey = MAIA_EXPLORER_CACHE.keys().next().value;
      if (oldestKey === undefined) break;
      MAIA_EXPLORER_CACHE.delete(oldestKey);
    }
    MAIA_EXPLORER_CACHE.set(cacheKey, moves);
    return moves;
  } catch (_error) {
    return [];
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

app.post('/api/maia-compare', async (req, res) => {
  const fen = req.body?.fen;
  if (!isValidFen(fen)) return res.status(400).json({ error: 'Invalid FEN' });
  const targetElo = clampElo(req.body?.targetElo ?? 1500);
  const playedUci = typeof req.body?.playedUci === 'string' ? req.body.playedUci.trim() : '';
  let engineLines = Array.isArray(req.body?.engineLines) ? req.body.engineLines : [];
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });

  try {
    const explorerPromise = fetchLichessHumanExplorer(fen, targetElo, controller.signal);
    if (!engineLines.length && !controller.signal.aborted) {
      const engine = await ensureEngineReady({ timeoutMs: 2500 });
      if (engine.available && !controller.signal.aborted) {
        try {
          const quick = await analyze(fen, 12, undefined, controller.signal, 3);
          engineLines = Array.isArray(quick?.alternatives) && quick.alternatives.length
            ? quick.alternatives
            : (quick?.bestMoveUci ? [{ bestMoveUci: quick.bestMoveUci, rawCp: quick.rawCp, pv: quick.pv }] : []);
        } catch (_error) {
          // Proceed with pure Maia cognitive prior + explorer if engine is busy.
        }
      }
    }
    const explorerMoves = await explorerPromise;
    if (res.writableEnded || controller.signal.aborted) return;
    const comparison = estimateMaiaMoves({
      fen,
      targetElo,
      engineLines,
      explorerMoves,
      playedUci
    });
    res.json(comparison);
  } catch (error) {
    if (res.writableEnded) return;
    res.status(500).json({ error: error.message || 'Could not compute Maia comparison' });
  }
});
app.post('/api/analyze/stream', async (req, res) => {
  const fen = req.body?.fen;
  if (typeof fen !== 'string' || !fen.trim() || fen.length > 120) return res.status(400).json({ error: 'A valid fen is required' });
  const depth = Number(req.body.depth || 18);
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) return res.status(400).json({ error: 'depth must be an integer from 1 to 30' });
  try { new Chess(fen); } catch (_error) { return res.status(400).json({ error: 'Invalid FEN' }); }

  const engine = await ensureEngineReady();
  if (!engine.available) return res.status(503).json({ error: `Stockfish is unavailable: ${engine.lastError || engine.lastProbeError || 'no ready worker'}`, hint: engine.hint, engine });

  res.status(200);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  let disconnected = false;
  const controller = new AbortController();
  // Keepalive comment frames prevent proxies/browsers from idle-killing long analyses.
  const heartbeatMs = Number(process.env.SSE_HEARTBEAT_MS || 15000);
  const heartbeat = setInterval(() => { if (!disconnected && !res.writableEnded) res.write(': ping\n\n'); }, heartbeatMs);
  heartbeat.unref?.();
  const send = (event, data) => {
    if (!disconnected && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  res.on('close', () => { disconnected = true; clearInterval(heartbeat); controller.abort(); });
  analyze(fen, depth, (update) => send('update', update), controller.signal, 1, (queue) => send('queue', queue))
    .then((result) => { send('complete', result); if (!res.writableEnded) res.end(); })
    .catch((error) => { send('error', { error: error.message || 'Stockfish analysis failed', hint: engine.hint || 'Stockfish restarts automatically; check /api/health or STOCKFISH_PATH if this repeats.' }); if (!res.writableEnded) res.end(); })
    .finally(() => clearInterval(heartbeat));
});
app.post('/api/bot/move', async (req, res) => {
  const deadlineMs = botDeadlineMs();
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const deadlineError = new Error(`Bot move exceeded the ${deadlineMs} ms request deadline`);
  let deadlineTimer;
  const deadline = new Promise((_resolve, reject) => {
    deadlineTimer = setTimeout(() => { controller.abort(); reject(deadlineError); }, deadlineMs);
    deadlineTimer.unref?.();
  });
  // The abort stops engine searches; the race ends the request even if the
  // engine layer never settles on the signal.
  const move = selectBotMove(
    req.body?.fen,
    String(req.body?.personaId || ''),
    (fen, depth) => analyze(fen, depth, undefined, controller.signal),
    { tilt: req.body?.tilt, targetElo: req.body?.targetElo }
  );
  try {
    const result = await Promise.race([move, deadline]);
    res.json(result);
  } catch (error) {
    if (res.writableEnded) return;
    if (error === deadlineError) return res.status(504).json({ error: error.message });
    const status = error instanceof BotRequestError ? error.status : engineErrorStatus(error);
    res.status(status).json({ error: error.message || 'Bot could not choose a move' });
  } finally {
    clearTimeout(deadlineTimer);
  }
});
app.post('/api/review', async (req, res) => {
  if (!req.body?.pgn) return res.status(400).json({ error: 'pgn is required' });
  if (String(req.body.pgn).length > MAX_PGN_CHARS) return res.status(413).json({ error: 'PGN exceeds the 512 KB limit' });
  const depth = Number(req.body.depth || 14);
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) return res.status(400).json({ error: 'depth must be an integer from 1 to 30' });
  if (req.body.queue !== undefined && !['interactive', 'batch'].includes(req.body.queue)) return res.status(400).json({ error: 'queue must be interactive or batch' });
  const classifierProfiles = ['none', 'chesscom-hybrid', ...Object.keys(CLASSIFICATION_PROFILES)];
  const classifierProfile = req.body.classifierProfile === undefined ? 'none' : req.body.classifierProfile;
  if (!classifierProfiles.includes(classifierProfile)) return res.status(400).json({ error: `classifierProfile must be one of: ${classifierProfiles.join(', ')}` });
  const fastMode = Boolean(req.body.fastMode);
  const engine = await ensureEngineReady();
  if (!engine.available) return res.status(503).json({ error: `Stockfish is unavailable: ${engine.lastError || engine.lastProbeError || 'no ready worker'}`, hint: engine.hint, engine });
  const reviewAnalyze = req.body.queue === 'interactive' ? analyze : analyzeBatch;
  // Stop engine work if the client disconnects before the review completes.
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try { res.json(await reviewGame(req.body.pgn, depth, reviewAnalyze, { signal: controller.signal, classifierProfile, fastMode })); } catch (error) {
    if (res.writableEnded) return;
    const status = engineErrorStatus(error, 400);
    res.status(status).json({
      error: error.message || 'Review failed',
      ...(error.code ? { code: error.code } : {}),
      ...(status === 502 || status === 503 || status === 504 ? { retryable: false } : {}),
      ...(status === 503 || status === 504 || status === 502 ? { hint: engine.hint || 'Stockfish restarts automatically; check /api/health or STOCKFISH_PATH if this repeats.' } : {})
    });
  }
});
app.post('/api/import/pgn', (req, res) => {
  const pgnInput = String(req.body?.pgn || '');
  if (pgnInput.length > MAX_PGN_CHARS) return res.status(413).json({ error: 'PGN exceeds the 512 KB limit' });
  try {
    const split = pgnInput.split(/(?=\[Event\s)/g).filter(Boolean);
    if (split.length > MAX_IMPORTED_GAMES) return res.status(413).json({ error: `PGN contains more than ${MAX_IMPORTED_GAMES} games` });
    res.json({ games: split.map((pgn) => ({ pgn, ...replayPgn(pgn) })) });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.get('/api/openings', (req, res) => {
  const query = String(req.query.q || '').trim().toLowerCase();
  const openings = OPENING_BOOK
    .filter(([name, moves, variation]) => !query || `${name} ${moves} ${variation}`.toLowerCase().includes(query))
    .map(([name, moves, variation]) => ({ name, moves, variation }));
  res.json({ openings });
});
app.post('/api/puzzles/generate', (req, res) => {
  if (typeof req.body?.pgn === 'string' && req.body.pgn.length > MAX_PGN_CHARS) return res.status(413).json({ error: 'PGN exceeds the 512 KB limit' });
  if (Array.isArray(req.body?.records) && JSON.stringify(req.body.records).length > MAX_RECORDS_CHARS) {
    return res.status(413).json({ error: 'Reviewed records exceed the 512 KB limit' });
  }
  try {
    // replayPgn records carry no classification, so puzzles can only come from reviewed records.
    if (!Array.isArray(req.body?.records)) return res.status(422).json({ error: 'PGN puzzle generation requires reviewed records; run /api/review first' });
    const puzzles = req.body.records.filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type));
    res.json({ puzzles });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/training/session', async (req, res) => {
  const positions = Array.isArray(req.body?.positions) ? req.body.positions.slice(0, 50) : [];
  if (!positions.length) return res.status(400).json({ error: 'positions are required' });
  res.json({ id: `training-${Date.now()}`, mode: req.body.mode || 'blunder-training', total: positions.length, positions });
});
// Separate local Offline Lichess CC0 Puzzle Database (1,500+ verified puzzles, zero network)
app.get('/api/puzzles/offline', (req, res) => {
  const count = Number(req.query.count || 24);
  if (!Number.isInteger(count) || count < 1 || count > 60) {
    return res.status(400).json({ error: 'count must be an integer from 1 to 60' });
  }
  const theme = normalizePuzzleTheme(req.query.theme);
  const minRating = req.query.minRating ? Number(req.query.minRating) : 0;
  const maxRating = req.query.maxRating ? Number(req.query.maxRating) : 3500;
  const payload = queryOfflinePuzzles({ count, theme, minRating, maxRating });
  return res.json(payload);
});

app.get('/api/puzzles/public', async (req, res) => {
  const count = Number(req.query.count || 24);
  if (!Number.isInteger(count) || count < 1 || count > 50) return res.status(400).json({ error: 'count must be an integer from 1 to 50' });
  const theme = normalizePuzzleTheme(req.query.theme);
  const sourceMode = String(req.query.source || 'auto').toLowerCase(); // offline | online | auto
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';

  // Dedicated offline mode: always serve immediately from our 1,500+ separate offline Lichess DB
  if (sourceMode === 'offline') {
    const minRating = req.query.minRating ? Number(req.query.minRating) : 0;
    const maxRating = req.query.maxRating ? Number(req.query.maxRating) : 3500;
    return res.json(queryOfflinePuzzles({ count, theme, minRating, maxRating }));
  }

  const cacheKey = `${sourceMode}:${theme}:${count}`;
  if (!refresh) {
    const cached = getCachedPuzzles(cacheKey);
    if (cached) return res.json(cached);
  }
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), 14000);
  timeout.unref?.();
  try {
    // Primary online source: 6.15M Lichess CC0 Puzzle Dataset (no 429 rate limits)
    const payload = await fetchOnlineDatasetPuzzles({ count, theme, signal: controller.signal });
    if (res.writableEnded) return;
    setCachedPuzzles(cacheKey, payload);
    return res.json(payload);
  } catch (onlineError) {
    if (res.writableEnded) return;
    return res.status(502).json({
      error: onlineError?.message || 'Could not fetch puzzle positions from the online puzzle service'
    });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/databases/stats', (_req, res) => {
  res.json(getDatabaseStats());
});

app.get('/api/databases/openings', async (req, res) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), 15000);
  timeout.unref?.();
  try {
    const { entries, source } = await loadEcoOpeningDatabase({
      fallbackBook: OPENING_BOOK,
      signal: controller.signal
    });
    if (res.writableEnded) return;
    const result = filterEcoEntries(entries, {
      query: req.query.q || '',
      eco: req.query.eco || '',
      limit: Number(req.query.limit || 40)
    });
    res.json({
      source,
      catalogSize: entries.length,
      total: result.total,
      entries: result.entries
    });
  } catch (error) {
    if (res.writableEnded) return;
    res.status(502).json({ error: error.message || 'Could not load online openings database' });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/databases/gm-roster', async (req, res) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), 12000);
  timeout.unref?.();
  try {
    const payload = await fetchTitledGmDirectory({
      query: req.query.q || '',
      limit: Number(req.query.limit || 30),
      signal: controller.signal
    });
    if (res.writableEnded) return;
    res.json(payload);
  } catch (error) {
    if (res.writableEnded) return;
    res.status(502).json({ error: error.message || 'Could not load titled GM directory' });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/databases/gm-games', async (req, res) => {
  const player = String(req.query.player || 'magnuscarlsen').trim();
  const max = Number(req.query.max || 12);
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), 15000);
  timeout.unref?.();
  try {
    const payload = await fetchLiveGmGames(player, { max, signal: controller.signal });
    if (res.writableEnded) return;
    res.json(payload);
  } catch (error) {
    if (res.writableEnded) return;
    const status = /Invalid grandmaster username/i.test(error.message) ? 400 : 502;
    res.status(status).json({ error: error.message || 'Could not load live grandmaster games' });
  } finally {
    clearTimeout(timeout);
  }
});

app.post('/api/training/woodpecker', (req, res) => {
  const positions = Array.isArray(req.body?.positions) ? req.body.positions.slice(0, 100) : [];
  const cycle = Math.max(1, Number(req.body?.cycle || 1));
  if (!positions.length) return res.status(400).json({ error: 'positions are required' });
  res.json({ id: `woodpecker-${Date.now()}`, cycle, total: positions.length, positions: positions.map((position, index) => ({ ...position, index, attempts: 0, passed: false })) });
});
app.post('/api/training/shield', async (req, res) => {
  const positions = Array.isArray(req.body?.positions) ? req.body.positions.slice(0, 50) : [];
  if (!positions.length) return res.status(400).json({ error: 'positions are required' });
  if (positions.some((position) => !isValidFen(position?.prevFen || position?.fen))) return res.status(400).json({ error: 'Every position must contain a valid FEN' });
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const puzzles = [];
    for (const position of positions) {
      if (controller.signal.aborted) break;
      const evaluation = await analyze(position.prevFen || position.fen, 10, undefined, controller.signal);
      puzzles.push({ ...position, engine: evaluation, prompt: `${position.color === 'w' ? 'White' : 'Black'} to play: find the safe move before committing.` });
    }
    if (res.writableEnded || controller.signal.aborted) return;
    res.json({ id: `shield-${Date.now()}`, total: puzzles.length, positions: puzzles });
  } catch (error) {
    if (res.writableEnded) return;
    res.status(engineErrorStatus(error)).json({ error: error.message || 'Could not prepare Blunder Shield positions' });
  }
});
app.get('/api/training/opening/:name', (req, res) => {
  try {
    const name = String(req.params.name || '').toLowerCase();
    const variation = String(req.query.variation || '').toLowerCase();
    const line = OPENING_BOOK.find(([opening, , variationName]) => opening.toLowerCase() === name && (!variation || variationName.toLowerCase() === variation)) || OPENING_BOOK.find(([opening]) => opening.toLowerCase() === name) || OPENING_BOOK.find(([opening]) => opening.toLowerCase().includes(name));
    if (!line) return res.status(404).json({ error: 'Opening not found' });
    const notation = line[1].split(' ');
    const isLondonPyramid = line[2] === 'London Pyramid';
    const londonReasons = {
      d4: 'Claim central space with the d-pawn and create the anchor for the London setup.',
      Nf3: 'Develop toward the center. The knight also adds a defender to d4.',
      Bf4: 'Develop the light-squared bishop outside the pawn chain before playing e3.',
      e3: 'Support d4 and open a diagonal for the dark-squared bishop.',
      c3: 'Complete the London pyramid: c3, d4, e3. The d4 pawn is supported by both neighboring pawns and the knight on f3.'
    };
    const purposeFor = (move, index) => {
      if (isLondonPyramid && londonReasons[move]) return londonReasons[move];
      if (/^O-O/.test(move)) return 'Secure the king and bring a rook closer to the center.';
      if (/^N/.test(move)) return 'Develop a knight toward central squares. Ask which central squares it controls and what it may attack next.';
      if (/^B/.test(move)) return 'Develop the bishop to an active diagonal. Notice which central or kingside squares it influences.';
      if (/^[ed][34]/.test(move)) return 'Claim or contest central space so your pieces have room and useful squares.';
      if (/^[c-f][34]/.test(move)) return 'Support the center or prepare a useful pawn break; check what squares become weaker as well as stronger.';
      if (/^Q/.test(move)) return 'Improve the queen only when it has a clear job and cannot be chased around by developing pieces.';
      return index === 0 ? 'Start by influencing the center and making development easier.' : 'Connect this move to the position’s plan: center, piece activity, king safety, or a pawn break.';
    };
    const position = new Chess();
    const moves = notation.map((san, index) => {
      const fenBefore = position.fen();
      const played = position.move(san);
      return {
        move: played.san,
        uci: played.lan,
        color: played.color,
        fenBefore,
        fenAfter: position.fen(),
        explanation: purposeFor(played.san, index)
      };
    });
    res.json({ id: `${line[0]}-${line[2]}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: line[0], variation: line[2], startFen: new Chess().fen(), moves });
  } catch (error) { res.status(400).json({ error: error.message || 'Could not load opening line' }); }
});
app.post('/api/dna', (req, res) => {
  const reviews = Array.isArray(req.body?.reviews) ? req.body.reviews : [];
  const records = reviews.flatMap((review) => review.records || []);
  const critical = records.filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type));
  const openingRecords = reviews.flatMap((review) => (review.records || []).slice(0, 10));
  const advantages = records.filter((record) => Number(record.classification?.beforeCp || 0) * (record.color === 'w' ? 1 : -1) > 150);
  const retained = advantages.filter((record) => Number(record.classification?.afterCp || 0) * (record.color === 'w' ? 1 : -1) > 0).length;
  const score = (value) => Math.max(0, Math.min(100, Math.round(value)));
  const dimensions = [
    { id: 'clock', label: 'Clock', score: null, detail: 'Clock-management scores require per-move clock annotations, which are not consistently present in imported games.' },
    { id: 'blunders', label: 'Blunders', score: records.length ? score(100 - critical.length / records.length * 500) : null, detail: `${critical.length} critical moves across ${records.length} reviewed plies; score is based on critical-move frequency.` },
    { id: 'conversion', label: 'Conversion', score: advantages.length ? score(retained / advantages.length * 100) : null, detail: advantages.length ? `Kept a positive evaluation after ${retained} of ${advantages.length} moves made from a greater-than-1.5-pawn advantage.` : 'No reviewed positions began with a clear advantage.' },
    { id: 'openings', label: 'Openings', score: openingRecords.length ? score(openingRecords.filter((record) => record.classification?.type === 'book').length / openingRecords.length * 100) : null, detail: `${openingRecords.filter((record) => record.classification?.type === 'book').length} of ${openingRecords.length} first-ten-ply moves matched the local opening book.` },
    { id: 'tactics', label: 'Tactics', score: null, detail: 'Puzzle accuracy is tracked in the browser from your attempts; send those attempts to score this dimension.' }
  ].sort((a, b) => (a.score === null ? 101 : a.score) - (b.score === null ? 101 : b.score));
  res.json({ games: reviews.length, dimensions });
});
const { buildChesscomUpstreamUrl, slimChesscomMonthlyArchive } = require('./chesscom-proxy');

// Serialize upstream api.chess.com fetches so concurrent rating sync and game
// import never collide and trigger Chess.com HTTP 429 rate limits.
const MAX_CHESSCOM_QUEUE = 64;
let chesscomFetchChain = Promise.resolve();
let pendingChesscomFetches = 0;
let lastChesscomFetchAt = 0;

function abortableDelay(ms, signal) {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = null;
    const finish = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    timer = setTimeout(finish, ms);
    timer.unref?.();
    signal?.addEventListener('abort', finish, { once: true });
  });
}

function scheduleChesscomFetch(url, options = {}) {
  if (options.signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }
  if (pendingChesscomFetches >= MAX_CHESSCOM_QUEUE) {
    return Promise.reject(new Error('Too many concurrent Chess.com requests queued'));
  }
  pendingChesscomFetches += 1;
  const run = async () => {
    try {
      if (options.signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const waitMs = Math.max(0, 80 - (Date.now() - lastChesscomFetchAt));
      if (waitMs > 0) {
        await abortableDelay(waitMs, options.signal);
      }
      if (options.signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      lastChesscomFetchAt = Date.now();
      let response = await fetch(url, options);
      if ((response.status === 429 || response.status === 503) && !options.signal?.aborted) {
        const retryAfter = Number(response.headers?.get?.('retry-after'));
        const backoffMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(2500, retryAfter * 1000)
          : 900;
        await abortableDelay(backoffMs, options.signal);
        if (!options.signal?.aborted) {
          lastChesscomFetchAt = Date.now();
          response = await fetch(url, options);
        }
      }
      return response;
    } finally {
      pendingChesscomFetches = Math.max(0, pendingChesscomFetches - 1);
    }
  };
  const next = chesscomFetchChain.then(run, run);
  chesscomFetchChain = next.then(() => {}, () => {});
  return next;
}

function pgnHasPlayableMove(pgn) {
  const text = String(pgn || '').trim();
  if (!text) return false;
  const movetext = text
    .replace(/^\[[^\]]*\]\s*$/gm, '')
    .replace(/\{[^}]*\}/g, ' ')
    .trim();
  return /\b1\.\s*(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O(?:-O)?)/.test(movetext);
}

app.get('/api/import/chesscom/:username', async (req, res) => {
  const username = String(req.params.username || '').trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(username)) return res.status(400).json({ error: 'Invalid Chess.com username' });
  const lowerUsername = username.toLowerCase();
  const scope = String(req.query.scope || 'recent').trim().toLowerCase();
  const isFullAccount = scope === 'full';
  const isExtended = scope === 'extended';
  const maxAllowed = isFullAccount ? 4000 : isExtended ? 1000 : 200;
  const max = Number(req.query.max || (isFullAccount ? 4000 : 20));
  if (!Number.isInteger(max) || max < 1 || max > maxAllowed) {
    return res.status(400).json({ error: `max must be an integer from 1 to ${maxAllowed}` });
  }
  const gameId = String(req.query.gameId || '').trim();
  if (gameId && !/^\d{5,20}$/.test(gameId)) return res.status(400).json({ error: 'gameId must contain 5 to 20 digits' });
  res.set('Cache-Control', 'no-store');
  const startedAt = Date.now();
  const HARD_TIMEOUT_MS = isFullAccount ? 180000 : isExtended ? 90000 : 45000;
  const SOFT_BUDGET_MS = isFullAccount ? 150000 : isExtended ? 75000 : 35000;
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), HARD_TIMEOUT_MS);
  timeout.unref?.();
  const upstreamHeaders = { Accept: 'application/json', 'User-Agent': 'OpenChessCoach/1.0 (chess game review)' };
  const isUsableGame = (game) => Boolean(game?.pgn && pgnHasPlayableMove(game.pgn)) && (!game.rules || game.rules === 'chess');
  const sortNewestFirst = (list) => [...list].sort((a, b) => Number(b?.end_time || 0) - Number(a?.end_time || 0));
  let games = [];
  try {
    if (req.query.year || req.query.month) {
      const year = Number(req.query.year || new Date().getUTCFullYear());
      const month = Number(req.query.month || new Date().getUTCMonth() + 1);
      if (!Number.isInteger(year) || year < 2007 || year > new Date().getUTCFullYear()) return res.status(400).json({ error: 'Invalid archive year' });
      if (!Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ error: 'Invalid archive month' });
      const archive = await scheduleChesscomFetch(`https://api.chess.com/pub/player/${encodeURIComponent(lowerUsername)}/games/${year}/${String(month).padStart(2, '0')}`, { headers: upstreamHeaders, cache: 'no-store', signal: controller.signal });
      if (!archive.ok) return res.status(archive.status).json({ error: 'Chess.com archive unavailable' });
      games = sortNewestFirst(((await archive.json()).games || []).filter(isUsableGame));
    } else {
      const archiveIndex = await scheduleChesscomFetch(`https://api.chess.com/pub/player/${encodeURIComponent(lowerUsername)}/games/archives`, { headers: upstreamHeaders, cache: 'no-store', signal: controller.signal });
      if (!archiveIndex.ok) return res.status(archiveIndex.status).json({ error: 'Chess.com archive list unavailable' });
      const archives = (await archiveIndex.json()).archives || [];
      const now = new Date();
      const currentMonthUrl = `https://api.chess.com/pub/player/${encodeURIComponent(lowerUsername)}/games/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const candidateUrls = [];
      const seenArchives = new Set();
      // Full-account sync walks every historical monthly archive; bounded syncs inspect up to the latest 24-48 months.
      const archiveWindow = isFullAccount ? [...archives].reverse() : archives.slice(isExtended ? -48 : -24).reverse();
      for (const candidate of [currentMonthUrl, ...archiveWindow]) {
        const key = String(candidate || '').toLowerCase();
        if (!key || seenArchives.has(key)) continue;
        seenArchives.add(key);
        candidateUrls.push(candidate);
      }
      const seenGameUrls = new Set();
      let hitRateLimit = false;
      for (const archiveUrl of candidateUrls) {
        if (games.length > 0 && Date.now() - startedAt > SOFT_BUDGET_MS) break;
        // Only ever fetch Chess.com API origins; upstream URLs are trusted data, not user config.
        let archiveOrigin;
        try { archiveOrigin = new URL(archiveUrl).origin; } catch (_error) { continue; }
        if (archiveOrigin !== 'https://api.chess.com') continue;
        const archive = await scheduleChesscomFetch(archiveUrl, { headers: upstreamHeaders, cache: 'no-store', signal: controller.signal });
        if (archive.status === 429) {
          hitRateLimit = true;
          break;
        }
        if (!archive.ok) continue;
        const archiveGames = sortNewestFirst(((await archive.json()).games || []).filter(isUsableGame));
        for (const game of archiveGames) {
          const urlKey = String(game.url || '');
          if (urlKey && seenGameUrls.has(urlKey)) continue;
          if (urlKey) seenGameUrls.add(urlKey);
          games.push(game);
          if (!gameId && games.length >= max) break;
        }
        if (!gameId && games.length >= max) break;
      }
      if (hitRateLimit && games.length === 0) {
        return res.status(429).json({ error: 'Chess.com is rate-limiting requests. Wait a minute, then retry.' });
      }
      games = sortNewestFirst(games);
    }
    if (gameId) games = games.filter((game) => String(game.url || '').split('/').filter(Boolean).pop() === gameId);
    res.json({
      source: 'chess.com',
      username,
      games: games.slice(0, max).map((game) => ({
        url: game.url,
        pgn: game.pgn,
        endTime: Number.isFinite(Number(game.end_time)) && Number(game.end_time) > 0 ? Number(game.end_time) * 1000 : null,
        accuracies: game.accuracies && typeof game.accuracies === 'object' ? game.accuracies : null,
        white: game.white?.username,
        black: game.black?.username,
        result: game.white?.result === 'win' ? '1-0' : game.black?.result === 'win' ? '0-1' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(game.white?.result) ? '1/2-1/2' : '*'
      }))
    });
  } catch (error) {
    if (games.length > 0 && !gameId) {
      games = sortNewestFirst(games);
      return res.json({
        source: 'chess.com',
        username,
        partial: true,
        games: games.slice(0, max).map((game) => ({
          url: game.url,
          pgn: game.pgn,
          endTime: Number.isFinite(Number(game.end_time)) && Number(game.end_time) > 0 ? Number(game.end_time) * 1000 : null,
          accuracies: game.accuracies && typeof game.accuracies === 'object' ? game.accuracies : null,
          white: game.white?.username,
          black: game.black?.username,
          result: game.white?.result === 'win' ? '1-0' : game.black?.result === 'win' ? '0-1' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(game.white?.result) ? '1/2-1/2' : '*'
        }))
      });
    }
    if (res.writableEnded) return;
    const reason = error.name === 'AbortError' ? 'request timed out' : error.message;
    res.status(502).json({ error: `Chess.com import failed: ${reason}` });
  } finally { clearTimeout(timeout); }
});

async function proxyChesscomJson(res, upstreamUrl, notFoundLabel, { transform = null } = {}) {
  if (!upstreamUrl) return res.status(400).json({ error: 'Invalid Chess.com request parameters' });
  res.set('Cache-Control', 'no-store');
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), 25000);
  timeout.unref?.();
  try {
    const upstream = await scheduleChesscomFetch(upstreamUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'OpenChessCoach/1.0 (chess rating sync)' },
      cache: 'no-store',
      signal: controller.signal
    });
    if (res.writableEnded) return;
    if (!upstream.ok) {
      const status = upstream.status === 404 || upstream.status === 429 ? upstream.status : 502;
      return res.status(status).json({ error: `Chess.com ${notFoundLabel} unavailable (${upstream.status})` });
    }
    const payload = await upstream.json();
    if (res.writableEnded) return;
    return res.json(typeof transform === 'function' ? transform(payload) : payload);
  } catch (error) {
    if (res.writableEnded) return;
    const status = error?.name === 'AbortError' ? 504 : 502;
    const reason = error?.name === 'AbortError' ? 'request timed out' : 'upstream request failed';
    return res.status(status).json({ error: `Chess.com ${notFoundLabel} failed: ${reason}` });
  } finally {
    clearTimeout(timeout);
  }
}

app.get('/api/rating/chesscom/:username/stats', async (req, res) => {
  const url = buildChesscomUpstreamUrl('stats', req.params.username);
  return proxyChesscomJson(res, url, 'stats');
});

app.get('/api/rating/chesscom/:username/archives', async (req, res) => {
  const url = buildChesscomUpstreamUrl('archives', req.params.username);
  return proxyChesscomJson(res, url, 'archives');
});

app.get('/api/rating/chesscom/:username/archives/:year/:month', async (req, res) => {
  const url = buildChesscomUpstreamUrl('month', req.params.username, {
    year: req.params.year,
    month: req.params.month
  });
  return proxyChesscomJson(res, url, 'monthly archive', { transform: slimChesscomMonthlyArchive });
});

app.get('/api/import/lichess/:username', async (req, res) => {
  const username = String(req.params.username || '').trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(username)) return res.status(400).json({ error: 'Invalid Lichess username' });
  const scope = String(req.query.scope || 'recent').trim().toLowerCase();
  const isFullAccount = scope === 'full';
  const isExtended = scope === 'extended';
  const maxAllowed = isFullAccount ? 4000 : isExtended ? 1000 : 200;
  const max = Number(req.query.max || (isFullAccount ? 4000 : 20));
  if (!Number.isInteger(max) || max < 1 || max > maxAllowed) {
    return res.status(400).json({ error: `max must be an integer from 1 to ${maxAllowed}` });
  }
  res.set('Cache-Control', 'no-store');
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), isFullAccount ? 180000 : isExtended ? 90000 : 45000);
  timeout.unref?.();
  const collected = [];
  const parseLine = (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let game;
    try { game = JSON.parse(trimmed); } catch (_err) { return; }
    if (game?.variant && game.variant !== 'standard') return;
    if (!pgnHasPlayableMove(game?.pgn)) return;
    collected.push({
      id: game.id,
      pgn: game.pgn,
      endTime: Number(game.lastMoveAt || game.createdAt) || null,
      white: game.players?.white?.user?.name,
      black: game.players?.black?.user?.name,
      result: game.winner === 'white' ? '1-0' : game.winner === 'black' ? '0-1' : game.status === 'draw' ? '1/2-1/2' : '*'
    });
  };
  try {
    const perfTypes = 'ultraBullet,bullet,blitz,rapid,classical,correspondence';
    const response = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${max}&perfType=${perfTypes}&clocks=true&evals=false&opening=true&pgnInJson=true`, { headers: { Accept: 'application/x-ndjson', 'User-Agent': 'OpenChessCoach/1.0 (chess game review)' }, cache: 'no-store', signal: controller.signal });
    if (!response.ok) return res.status(response.status).json({ error: response.status === 429 ? 'Lichess is rate-limiting requests. Wait a minute, then retry.' : 'Lichess games unavailable' });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let totalBytes = 0;
    const maxBytes = isFullAccount ? 40 * 1024 * 1024 : isExtended ? 15 * 1024 * 1024 : 5 * 1024 * 1024;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        if (isFullAccount && collected.length > 0) break;
        const capError = new Error('Lichess returned too much data');
        capError.fatal = true;
        throw capError;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) parseLine(line);
    }
    if (buffer.trim()) parseLine(buffer);
    res.json({ source: 'lichess', username, games: collected.slice(0, max) });
  } catch (error) {
    if (res.writableEnded) return;
    if (!error?.fatal && collected.length > 0) {
      return res.json({ source: 'lichess', username, partial: true, games: collected.slice(0, max) });
    }
    const reason = error.name === 'AbortError' ? 'request timed out' : error.message;
    res.status(502).json({ error: `Lichess import failed: ${reason}` });
  } finally { clearTimeout(timeout); }
});
async function remoteCoachReply(provider, config, question, review, history = [], parentSignal = null) {
  const base = validateCoachEndpointUrl(
    config.baseUrl,
    provider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1'
  );
  const model = String(config.model || (provider === 'ollama' ? 'llama3.2' : '')).trim();
  if (!model) throw new Error('Choose a model in Settings first');

  const sourceRecords = Array.isArray(review?.records) ? review.records : [];
  const summarizeMove = (record) => ({
    move: `${record.moveNumber}${record.color === 'w' ? '.' : '...'} ${record.san}`,
    classification: record.classification?.type,
    bestMove: record.classification?.bestMove || record.classification?.bestMoveUci,
    winDrop: record.classification?.winDrop,
    beforeCp: record.classification?.beforeCp,
    afterCp: record.classification?.afterCp
  });
  const records = sourceRecords.slice(0, 80).map(summarizeMove);
  const criticalMoves = sourceRecords.filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type))
    .sort((a, b) => Number(b.classification?.winDrop || 0) - Number(a.classification?.winDrop || 0))
    .slice(0, 12).map(summarizeMove);
  const game = {
    players: `${review?.headers?.White || 'White'} vs ${review?.headers?.Black || 'Black'}`,
    result: review?.headers?.Result || 'unknown',
    summaries: review?.summaries || {},
    moves: records,
    mostCriticalMoves: criticalMoves
  };
  const safeHistory = (Array.isArray(history) ? history : []).slice(-12).filter((item) => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string').map((item) => ({ role: item.role, content: item.content.slice(0, 4000) }));
  const messages = [
    { role: 'system', content: 'You are a friendly, practical chess coach. Base claims on the supplied reviewed-game evidence. If the data does not answer something, say so. Give concise, actionable explanations and do not claim a move is best unless the analysis says it is.' },
    { role: 'user', content: `Reviewed game data:\n${JSON.stringify(game)}` },
    ...safeHistory,
    { role: 'user', content: question }
  ];
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  if (parentSignal?.aborted) controller.abort();
  const timeout = setTimeout(() => controller.abort(), 60000);
  timeout.unref?.();
  try {
    let endpoint;
    let headers = { 'Content-Type': 'application/json' };
    let body;
    if (provider === 'ollama') {
      const path = base.pathname.replace(/\/+$/, '');
      endpoint = path.endsWith('/api/chat') ? `${base.origin}${path}` : `${base.origin}${path.endsWith('/api') ? path : `${path}/api`}/chat`;
      body = JSON.stringify({ model, messages, stream: false, options: { num_predict: 600 } });
    } else {
      if (provider !== 'cloud') throw new Error('Unknown coach provider');
      const apiKey = String(config.apiKey || '').trim();
      if (!apiKey) throw new Error('Add your cloud API key in Settings');
      const path = base.pathname.replace(/\/+$/, '');
      endpoint = `${base.origin}${path.endsWith('/chat/completions') ? path : `${path}/chat/completions`}`;
      headers.Authorization = `Bearer ${apiKey}`;
      body = JSON.stringify({ model, messages, temperature: 0.6, max_tokens: 600 });
    }
    const response = await fetch(endpoint, { method: 'POST', headers, body, signal: controller.signal });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch (_error) { throw new Error(`Coach returned an invalid response (${response.status})`); }
    if (!response.ok) throw new Error(data.error?.message || data.error || `Coach request failed (${response.status})`);
    const reply = provider === 'ollama' ? data.message?.content : data.choices?.[0]?.message?.content;
    if (!reply) throw new Error('Coach returned an empty response');
    return String(reply).trim();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Coach request timed out after 60 seconds');
    throw error;
  } finally {
    clearTimeout(timeout);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

app.get('/api/coach/ollama/models', async (req, res) => {
  const baseUrl = String(req.query.baseUrl || 'http://127.0.0.1:11434').trim();
  if (baseUrl.length > 500) return res.status(400).json({ error: 'Ollama URL is too long' });
  let base;
  try { base = new URL(baseUrl); } catch (_error) { return res.status(400).json({ error: 'Enter a valid Ollama URL' }); }
  const localHost = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && localHost)) return res.status(400).json({ error: 'Ollama must use HTTPS or a localhost HTTP URL' });
  const path = base.pathname.replace(/\/+$/, '');
  const endpoint = path.endsWith('/api/tags') ? `${base.origin}${path}` : `${base.origin}${path.endsWith('/api') ? path : `${path}/api`}/tags`;
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const timeout = setTimeout(() => controller.abort(), 8000);
  timeout.unref?.();
  try {
    const response = await fetch(endpoint, { signal: controller.signal });
    const text = await response.text();
    if (res.writableEnded) return;
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch (_error) { return res.status(502).json({ error: 'Ollama returned an invalid model list' }); }
    if (!response.ok) return res.status(502).json({ error: data.error || `Ollama model discovery failed (${response.status})` });
    res.json({ models: (data.models || []).map((model) => ({ name: model.name, size: model.size })).filter((model) => model.name) });
  } catch (error) {
    if (res.writableEnded) return;
    const message = error.name === 'AbortError' ? 'Ollama model discovery timed out' : `Could not connect to Ollama: ${error.message}`;
    res.status(502).json({ error: message });
  } finally { clearTimeout(timeout); }
});

app.post('/api/coach/hint', async (req, res) => {
  const fen = String(req.body?.fen || '').trim();
  if (!fen || fen.length > 120) return res.status(400).json({ error: 'A valid puzzle position is required' });
  const color = req.body?.color === 'b' ? 'Black' : req.body?.color === 'w' ? 'White' : '';
  if (!color) return res.status(400).json({ error: 'Puzzle side to move is required' });
  try {
    const position = new Chess(fen);
    if (position.turn() !== req.body.color) return res.status(400).json({ error: 'Puzzle side to move does not match the position' });
  } catch (_error) { return res.status(400).json({ error: 'A valid puzzle position is required' }); }
  const provider = String(req.body?.provider || 'local').toLowerCase();
  if (provider === 'local') return res.json({ provider, hint: 'Look for the piece with the most active options, but choose the move yourself.' });
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const prompt = `Give one very small chess hint for ${color} to move in this position: ${fen}. You must not state or imply the solution move, move notation, destination square, sequence, or tactical line. The maximum detail allowed is the type of piece to consider. Return only valid JSON exactly like {"piece":"rook"}; piece must be one of pawn, knight, bishop, rook, queen, king, or none. Use none if unsure. Do not include any other text.`;
    const raw = await remoteCoachReply(provider, req.body?.config || {}, prompt, null, [], controller.signal);
    if (res.writableEnded) return;
    const json = raw.match(/\{[\s\S]*\}/)?.[0];
    let piece = 'none';
    try {
      const parsed = json ? JSON.parse(json) : {};
      const candidate = String(parsed.piece || '').toLowerCase();
      if (['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'].includes(candidate)) piece = candidate;
    } catch (_error) { /* Invalid model output is replaced with a safe generic hint. */ }
    const hint = piece === 'none' ? 'Look for the piece with the most active options.' : `Take a closer look at your ${piece}.`;
    return res.json({ provider, hint });
  } catch (error) {
    if (res.writableEnded) return;
    return res.status(502).json({ provider, error: error.message || 'OpenCoach could not create a clue' });
  }
});

app.post('/api/coach/explain-move', async (req, res) => {
  const fen = String(req.body?.fen || '').trim();
  const uci = String(req.body?.moveUci || '').trim();
  const provider = String(req.body?.provider || 'local').toLowerCase();
  const depth = Number(req.body?.depth || 12);
  if (!fen || fen.length > 120) return res.status(400).json({ error: 'A valid puzzle position is required' });
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return res.status(400).json({ error: 'A valid solution move is required' });
  if (!Number.isInteger(depth) || depth < 6 || depth > 20) return res.status(400).json({ error: 'depth must be an integer from 6 to 20' });
  let position;
  let move;
  try {
    position = new Chess(fen);
    move = position.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci[4] ? { promotion: uci[4] } : {}) });
  } catch (_error) { return res.status(400).json({ error: 'A valid puzzle position and legal solution move are required' }); }

  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const [before, after] = await Promise.all([
      analyze(fen, depth, undefined, controller.signal),
      analyze(position.fen(), depth, undefined, controller.signal)
    ]);
    if (res.writableEnded) return;
    const sideFactor = move.color === 'w' ? 1 : -1;
    const sideGain = (Number(after.rawCp || 0) - Number(before.rawCp || 0)) * sideFactor;
    const agreesWithEngine = before.bestMoveUci === uci;
    const evidence = {
      move: move.san,
      solutionUci: uci,
      engineMove: before.bestMoveUci,
      agreesWithEngine,
      depth,
      beforeWhiteScore: before.score,
      afterWhiteScore: after.score,
      sideToMove: move.color === 'w' ? 'White' : 'Black',
      positionFen: fen,
      afterMoveFen: position.fen(),
      sideEvaluationChange: `${sideGain >= 0 ? '+' : ''}${(sideGain / 100).toFixed(1)}`,
      givesCheck: move.san.includes('+') || move.san.includes('#'),
      captured: move.captured || null,
      promotion: move.promotion || null
    };
    let explanation;
    if (provider === 'local') {
      const reasons = [];
      if (evidence.givesCheck) reasons.push('It gives check, so the opponent must answer the king threat.');
      if (evidence.captured) reasons.push(`It captures a ${evidence.captured}.`);
      if (evidence.promotion) reasons.push(`It promotes the pawn to a ${evidence.promotion}.`);
      const engineNote = agreesWithEngine
        ? `Stockfish also selects ${move.san} as its top move at depth ${depth}.`
        : `The puzzle solution is ${move.san}; at depth ${depth}, Stockfish currently prefers ${before.bestMoveUci || 'another move'}, so treat that comparison as engine guidance rather than certainty.`;
      const evaluationNote = `The evaluation for ${evidence.sideToMove} changes from ${before.score} to ${after.score} after the move.`;
      explanation = [engineNote, evaluationNote, ...reasons, 'Use the analysis board to test the opponent’s strongest reply and see which threats survive.'].join(' ');
    } else {
      const prompt = `A student solved this chess puzzle with ${move.san} (${uci}). Explain the strategic or tactical reason this move is strong in plain language, then suggest one question they can test on the analysis board. Use only these engine facts: ${JSON.stringify(evidence)}. Do not invent a forced line or claim Stockfish agrees unless agreesWithEngine is true. Keep it concise and suitable for a learner.`;
      explanation = await remoteCoachReply(provider, req.body?.config || {}, prompt, null, [], controller.signal);
    }
    if (res.writableEnded) return;
    res.json({ provider, explanation, evidence });
  } catch (error) {
    if (res.writableEnded) return;
    res.status(engineErrorStatus(error)).json({ error: error.message || 'Could not analyze this solution' });
  }
});

app.post('/api/coach', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'question is required' });
  const recordsProblem = reviewRecordsProblem(req.body?.review);
  if (recordsProblem) return res.status(400).json({ error: recordsProblem });
  const provider = String(req.body?.provider || 'local').toLowerCase();
  if (provider !== 'local') {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const result = await runToolCallingCoach({
        provider,
        config: req.body?.config || {},
        question,
        review: req.body?.review,
        history: req.body?.history,
        analyzeFn: analyze,
        signal: controller.signal
      });
      if (!res.writableEnded) {
        return res.json({
          provider,
          reply: result.reply,
          toolCalls: result.toolCalls
        });
      }
      return;
    } catch (error) {
      if (!res.writableEnded) return res.status(502).json({ provider, error: error.message || 'Coach request failed' });
      return;
    }
  }

  // Built-in local coach: if the user pastes a FEN, run real Stockfish + Tactical Analyzer
  const fenMatch = question.match(FEN_IN_TEXT_RE);
  if (fenMatch && fenMatch[1]) {
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    const fen = fenMatch[1].trim();
    const ctx = { analyzeFn: analyze, review: req.body?.review, signal: controller.signal };
    const [tactics, engine] = await Promise.all([
      executeCoachTool('inspect_position_tactics', { fen }, ctx),
      executeCoachTool('stockfish_analyze_position', { fen, depth: 14, multiPv: 3 }, ctx)
    ]);
    const toolCalls = [
      {
        name: 'inspect_position_tactics',
        label: TOOL_LABELS.inspect_position_tactics,
        args: 'board geometry & tactics',
        summary: summarizeToolResult('inspect_position_tactics', tactics),
        ok: Boolean(tactics.ok)
      },
      {
        name: 'stockfish_analyze_position',
        label: TOOL_LABELS.stockfish_analyze_position,
        args: 'depth 14 · MultiPV 3',
        summary: summarizeToolResult('stockfish_analyze_position', engine),
        ok: Boolean(engine.ok)
      }
    ];
    const parts = [];
    if (engine.ok) {
      parts.push(`Stockfish (depth ${engine.depth}) evaluates this position at ${engine.score || '0.00'} with ${engine.sideToMove} to move.`);
      if (engine.bestMoveSan) parts.push(`Top choice: ${engine.bestMoveSan}${engine.topLines?.[0]?.lineSan ? ` (${engine.topLines[0].lineSan})` : ''}.`);
    }
    if (tactics.ok) {
      if (tactics.hangingPieces?.length) {
        parts.push(`Undefended targets: ${tactics.hangingPieces.map((h) => `${h.color} ${h.piece} on ${h.square}`).join(', ')}.`);
      }
      if (tactics.forcingMoves?.checks?.length) {
        parts.push(`Available checks: ${tactics.forcingMoves.checks.slice(0, 5).join(', ')}.`);
      }
    }
    if (!res.writableEnded) {
      return res.json({
        provider: 'local',
        reply: parts.join(' ') || 'Inspected the position, though Stockfish could not evaluate it right now.',
        toolCalls
      });
    }
    return;
  }

  const lowered = question.toLowerCase();
  const records = Array.isArray(req.body?.review?.records) ? req.body.review.records : [];
  if (!records.length) {
    return res.json({ provider: 'local', reply: 'No reviewed game is loaded yet. Import and review a game first, then I can point to your biggest mistake and training priority. You can also paste any FEN string here to run Stockfish and tactical inspection directly.', toolCalls: [] });
  }
  const critical = records.filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type));
  const biggest = [...critical].sort((a, b) => Number(b.classification?.winDrop || 0) - Number(a.classification?.winDrop || 0))[0];
  let reply = 'I can explain this review, identify your biggest error, or suggest a training priority. Ask about a move, opening, or recurring pattern.';
  if (lowered.includes('biggest') || lowered.includes('mistake') || lowered.includes('blunder')) {
    reply = biggest
      ? `Your largest reviewed problem was ${biggest.moveNumber}${biggest.color === 'w' ? '.' : '...'} ${biggest.san}, classified as ${biggest.classification.type} with a ${Number(biggest.classification.winDrop || 0).toFixed(1)}% expected-score drop. Try the position again and compare your move with ${biggest.classification.bestMove || biggest.bestMoveUci || 'the engine suggestion'}.`
      : 'No mistakes or blunders were found in the saved reviews available to me. Focus on consistency and compare positions where the evaluation changed sharply.';
  } else if (lowered.includes('opening')) {
    reply = 'Review the first move where your play leaves a familiar opening pattern. Ask what the move was trying to achieve, then compare development, center control, and king safety with the engine suggestion.';
  } else if (lowered.includes('accuracy')) {
    reply = `The current review reports ${req.body?.review?.summaries?.w?.accuracy ?? '—'}% White accuracy and ${req.body?.review?.summaries?.b?.accuracy ?? '—'}% Black accuracy across ${records.length} plies. Accuracy is a summary; the critical-move list explains where it was earned or lost.`;
  } else if (['improve', 'quickest', 'next', 'priority', 'train'].some((term) => lowered.includes(term))) {
    const counts = critical.reduce((result, record) => { const type = record.classification?.type; result[type] = (result[type] || 0) + 1; return result; }, {});
    const pattern = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    reply = biggest
      ? `Start with ${pattern?.[0] || biggest.classification.type} positions: this review has ${pattern?.[1] || 1} of them, and the largest evaluation drop was ${biggest.moveNumber}${biggest.color === 'w' ? '.' : '...'} ${biggest.san}. Practice that position before adding more opening memorization.`
      : 'This review has no critical errors to target. Keep reviewing your games and focus on candidate moves, checks, captures, and threats before each decision.';
  }
  res.json({
    provider: 'local',
    reply,
    toolCalls: [{
      name: 'inspect_reviewed_game',
      label: TOOL_LABELS.inspect_reviewed_game,
      args: `${records.length} plies`,
      summary: `${critical.length} critical move${critical.length === 1 ? '' : 's'} checked`,
      ok: true
    }]
  });
});

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const MAX_CONCURRENT_EXPORTS = 2;
let activeCodebaseExports = 0;

app.get('/api/export/codebase/info', async (_req, res) => {
  res.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  try {
    const manifest = await collectExportFiles(REPO_ROOT);
    res.json({
      fileCount: manifest.fileCount,
      totalBytes: manifest.totalBytes,
      filename: buildArchiveFilename()
    });
  } catch (_error) {
    res.status(500).json({ error: 'Could not inspect workspace files for export.' });
  }
});

app.get('/api/export/codebase.zip', async (_req, res) => {
  if (activeCodebaseExports >= MAX_CONCURRENT_EXPORTS) {
    return res.status(429).json({ error: 'Another codebase export is already in progress. Please wait a moment.' });
  }
  activeCodebaseExports += 1;
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const manifest = await collectExportFiles(REPO_ROOT);
    const filename = buildArchiveFilename();
    res.status(200);
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Export-File-Count': String(manifest.fileCount),
      'X-Export-Uncompressed-Bytes': String(manifest.totalBytes),
      'Access-Control-Expose-Headers': 'Content-Disposition, X-Export-File-Count, X-Export-Uncompressed-Bytes'
    });
    res.flushHeaders();

    await streamZipArchive(manifest.files, res, { signal: controller.signal });
    if (!res.writableEnded) res.end();
  } catch (_error) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Could not generate the codebase ZIP archive.' });
    } else if (!res.writableEnded) {
      res.destroy();
    }
  } finally {
    activeCodebaseExports = Math.max(0, activeCodebaseExports - 1);
  }
});

const webDistDir = path.resolve(__dirname, '..', '..', 'web', 'dist');
if (fs.existsSync(path.join(webDistDir, 'index.html'))) {
  app.use(express.static(webDistDir));
  app.get('*', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
}

app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
  if (error instanceof SyntaxError && error.status === 400) return res.status(400).json({ error: 'Malformed JSON request body.' });
  return next(error);
});

if (require.main === module) {
  // PORT=0 is used by some hosts to request an ephemeral port, but dev proxies
  // need a predictable API port, so zero/invalid values fall back to 5000.
  const host = process.env.HOST || '127.0.0.1';
  const server = app.listen(port, host, () => {
    console.log(`OpenChessCoach listening on http://${host}:${port}`);
    startEngineHealthMonitor();
  });
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  // A busy port must fail clearly, never silently move to another port.
  server.on('error', (error) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.error(`Port ${port} on ${host} is already in use. Stop the other process or set PORT to a free port.`);
    shutdown();
    process.exit(1);
  });
  // Retire Stockfish children before exit so they never outlive the API on Windows.
  const shutdownAndExit = () => { shutdown(); process.exit(0); };
  process.once('SIGINT', shutdownAndExit);
  process.once('SIGTERM', shutdownAndExit);
}

module.exports = { app };
