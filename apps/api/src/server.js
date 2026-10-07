const express = require('express');
const cors = require('cors');
const { Chess } = require('chess.js');
const { replayPgn, OPENING_BOOK } = require('@openchesscoach/core');
const { analyze, analyzeBatch, engineStatus, shutdown } = require('./engine');
const { reviewGame } = require('./review');
const { PERSONAS, BotRequestError, selectBotMove } = require('./bot');

const app = express();
// Environment: ALLOWED_ORIGINS is a comma-separated CORS allowlist
//   (default http://localhost:5173,http://127.0.0.1:5173 — the Vite dev server).
//   In dev the web app talks to the API through Vite's /api proxy, so browsers
//   send no Origin header and are unaffected; the list only governs genuine
//   cross-origin browser calls.
//   HOST is the bind interface (default 127.0.0.1) to keep the engine API local.
const allowedOrigins = String(process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '2mb' }));

function isValidFen(fen) {
  if (typeof fen !== 'string' || !fen.trim() || fen.length > 120) return false;
  try { new Chess(fen); return true; } catch (_error) { return false; }
}

// Input caps: PGNs are ~4.5 KB per 40-move game; 512 KB covers ~100 long games.
const MAX_PGN_CHARS = 512 * 1024;
const MAX_IMPORTED_GAMES = 50;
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

app.get('/api/health', (_req, res) => {
  const { path: _enginePath, ...engine } = engineStatus();
  res.status(engine.available ? 200 : 503).json({ ok: engine.available, service: 'openchesscoach-api', engine });
});
app.post('/api/analyze', async (req, res) => {
  const fen = req.body?.fen;
  if (!isValidFen(fen)) return res.status(400).json({ error: 'Invalid FEN' });
  const depth = Number(req.body.depth || 14);
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) return res.status(400).json({ error: 'depth must be an integer from 1 to 30' });
  try { res.json(await analyze(fen, depth)); } catch (error) { res.status(503).json({ error: error.message }); }
});
app.post('/api/analyze/stream', (req, res) => {
  const fen = req.body?.fen;
  if (typeof fen !== 'string' || !fen.trim() || fen.length > 120) return res.status(400).json({ error: 'A valid fen is required' });
  const depth = Number(req.body.depth || 18);
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) return res.status(400).json({ error: 'depth must be an integer from 1 to 30' });
  try { new Chess(fen); } catch (_error) { return res.status(400).json({ error: 'Invalid FEN' }); }

  res.status(200);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  let disconnected = false;
  const controller = new AbortController();
  // Keepalive comment frames prevent proxies/browsers from idle-killing long analyses.
  const heartbeatMs = Number(process.env.SSE_HEARTBEAT_MS || 15000);
  const heartbeat = setInterval(() => { if (!disconnected && !res.writableEnded) res.write(': ping\n\n'); }, heartbeatMs);
  const send = (event, data) => {
    if (!disconnected && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  res.on('close', () => { disconnected = true; clearInterval(heartbeat); controller.abort(); });
  analyze(fen, depth, (update) => send('update', update), controller.signal)
    .then((result) => { send('complete', result); if (!res.writableEnded) res.end(); })
    .catch((error) => { send('error', { error: error.message || 'Stockfish analysis failed' }); if (!res.writableEnded) res.end(); })
    .finally(() => clearInterval(heartbeat));
});
app.post('/api/bot/move', async (req, res) => {
  try {
    const result = await selectBotMove(req.body?.fen, String(req.body?.personaId || ''), analyze, { tilt: req.body?.tilt });
    res.json(result);
  } catch (error) {
    const status = error instanceof BotRequestError ? error.status : 503;
    res.status(status).json({ error: error.message || 'Bot could not choose a move' });
  }
});
app.post('/api/review', async (req, res) => {
  if (!req.body?.pgn) return res.status(400).json({ error: 'pgn is required' });
  if (String(req.body.pgn).length > MAX_PGN_CHARS) return res.status(413).json({ error: 'PGN exceeds the 512 KB limit' });
  const depth = Number(req.body.depth || 14);
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) return res.status(400).json({ error: 'depth must be an integer from 1 to 30' });
  if (req.body.queue !== undefined && !['interactive', 'batch'].includes(req.body.queue)) return res.status(400).json({ error: 'queue must be interactive or batch' });
  const reviewAnalyze = req.body.queue === 'interactive' ? analyze : analyzeBatch;
  // Stop engine work if the client disconnects before the review completes.
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try { res.json(await reviewGame(req.body.pgn, depth, reviewAnalyze, { signal: controller.signal })); } catch (error) {
    if (res.writableEnded) return;
    const engineFailure = /engine|timeout|stockfish/i.test(error.message || '');
    res.status(engineFailure ? 503 : 400).json({ error: error.message || 'Review failed' });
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
app.get('/api/puzzles/public', async (req, res) => {
  const count = Number(req.query.count || 24);
  if (!Number.isInteger(count) || count < 1 || count > 40) return res.status(400).json({ error: 'count must be an integer from 1 to 40' });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`https://lichess.org/api/puzzle/batch/mix?nb=${count}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'OpenChessCoach/0.1 (chess tactics training)' },
      signal: controller.signal
    });
    const data = await response.json();
    if (!response.ok) return res.status(502).json({ error: data.error || `Public puzzle service returned ${response.status}` });
    const puzzles = (data.puzzles || []).filter((entry) => entry.puzzle?.id && entry.puzzle?.solution?.length && entry.game?.pgn)
      .map(({ puzzle, game }) => ({
        puzzle: { id: puzzle.id, initialPly: puzzle.initialPly, rating: puzzle.rating, themes: puzzle.themes, solution: puzzle.solution },
        game: { id: game.id, pgn: game.pgn, perf: game.perf?.name, players: (game.players || []).map((player) => ({ name: player.name, color: player.color })) }
      }));
    if (!puzzles.length) return res.status(502).json({ error: 'The public puzzle service returned no usable positions' });
    res.json({ source: 'Lichess public puzzles', puzzles });
  } catch (error) {
    const message = error.name === 'AbortError' ? 'Fetching public Woodpecker positions timed out' : `Could not fetch public Woodpecker positions: ${error.message}`;
    res.status(502).json({ error: message });
  } finally { clearTimeout(timeout); }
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
  try {
    const puzzles = [];
    for (const position of positions) {
      const evaluation = await analyze(position.prevFen || position.fen, 10);
      puzzles.push({ ...position, engine: evaluation, prompt: `${position.color === 'w' ? 'White' : 'Black'} to play: find the safe move before committing.` });
    }
    res.json({ id: `shield-${Date.now()}`, total: puzzles.length, positions: puzzles });
  } catch (error) { res.status(503).json({ error: error.message || 'Could not prepare Blunder Shield positions' }); }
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
app.get('/api/import/chesscom/:username', async (req, res) => {
  const username = String(req.params.username || '').trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(username)) return res.status(400).json({ error: 'Invalid Chess.com username' });
  const max = Number(req.query.max || 20);
  if (!Number.isInteger(max) || max < 1 || max > 50) return res.status(400).json({ error: 'max must be an integer from 1 to 50' });
  const gameId = String(req.query.gameId || '').trim();
  if (gameId && !/^\d{5,20}$/.test(gameId)) return res.status(400).json({ error: 'gameId must contain 5 to 20 digits' });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    let games = [];
    if (req.query.year || req.query.month) {
      const year = Number(req.query.year || new Date().getUTCFullYear());
      const month = Number(req.query.month || new Date().getUTCMonth() + 1);
      if (!Number.isInteger(year) || year < 2007 || year > new Date().getUTCFullYear()) return res.status(400).json({ error: 'Invalid archive year' });
      if (!Number.isInteger(month) || month < 1 || month > 12) return res.status(400).json({ error: 'Invalid archive month' });
      const archive = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${year}/${String(month).padStart(2, '0')}`, { signal: controller.signal });
      if (!archive.ok) return res.status(archive.status).json({ error: 'Chess.com archive unavailable' });
      games = ((await archive.json()).games || []).reverse();
    } else {
      const archiveIndex = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`, { signal: controller.signal });
      if (!archiveIndex.ok) return res.status(archiveIndex.status).json({ error: 'Chess.com archive list unavailable' });
      const archives = (await archiveIndex.json()).archives || [];
      for (const archiveUrl of archives.slice(-24).reverse()) {
        // Only ever fetch Chess.com API origins; upstream URLs are trusted data, not user config.
        let archiveOrigin;
        try { archiveOrigin = new URL(archiveUrl).origin; } catch (_error) { continue; }
        if (archiveOrigin !== 'https://api.chess.com') continue;
        const archive = await fetch(archiveUrl, { signal: controller.signal });
        if (!archive.ok) continue;
        const archiveGames = (await archive.json()).games || [];
        for (let index = archiveGames.length - 1; index >= 0 && games.length < max; index -= 1) games.push(archiveGames[index]);
        if (games.length >= max) break;
      }
    }
    if (gameId) games = games.filter((game) => String(game.url || '').split('/').filter(Boolean).pop() === gameId);
    res.json({ source: 'chess.com', username, games: games.slice(0, max).map((game) => ({ url: game.url, pgn: game.pgn, white: game.white?.username, black: game.black?.username, result: game.white?.result === 'win' ? '1-0' : game.black?.result === 'win' ? '0-1' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(game.white?.result) ? '1/2-1/2' : '*' })) });
  } catch (error) {
    const reason = error.name === 'AbortError' ? 'request timed out' : error.message;
    res.status(502).json({ error: `Chess.com import failed: ${reason}` });
  } finally { clearTimeout(timeout); }
});
app.get('/api/import/lichess/:username', async (req, res) => {
  const username = String(req.params.username || '').trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(username)) return res.status(400).json({ error: 'Invalid Lichess username' });
  const max = Number(req.query.max || 20);
  if (!Number.isInteger(max) || max < 1 || max > 50) return res.status(400).json({ error: 'max must be an integer from 1 to 50' });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${max}&clocks=true&evals=false&opening=true&pgnInJson=true`, { headers: { Accept: 'application/x-ndjson' }, signal: controller.signal });
    if (!response.ok) return res.status(response.status).json({ error: 'Lichess games unavailable' });
    const body = await readCappedText(response);
    const games = body.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)).map((game) => ({ id: game.id, pgn: game.pgn, white: game.players?.white?.user?.name, black: game.players?.black?.user?.name, result: game.winner === 'white' ? '1-0' : game.winner === 'black' ? '0-1' : game.status === 'draw' ? '1/2-1/2' : '*' }));
    res.json({ source: 'lichess', username, games });
  } catch (error) {
    const reason = error.name === 'AbortError' ? 'request timed out' : error.message;
    res.status(502).json({ error: `Lichess import failed: ${reason}` });
  } finally { clearTimeout(timeout); }
});
async function remoteCoachReply(provider, config, question, review, history = []) {
  const baseUrl = String(config.baseUrl || (provider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1')).trim();
  if (baseUrl.length > 500) throw new Error('Coach endpoint URL is too long');
  let base;
  try { base = new URL(baseUrl); } catch (_error) { throw new Error('Enter a valid coach endpoint URL'); }
  const localHost = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && localHost)) throw new Error('Coach endpoints must use HTTPS, except for localhost');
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
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    let endpoint;
    let headers = { 'Content-Type': 'application/json' };
    let body;
    if (provider === 'ollama') {
      const path = base.pathname.replace(/\/+$/, '');
      endpoint = path.endsWith('/api/chat') ? `${base.origin}${path}` : `${base.origin}${path.endsWith('/api') ? path : `${path}/api`}/chat`;
      body = JSON.stringify({ model, messages, stream: false, options: { num_predict: 600 } });
    } else {
      if (!['cloud', 'openai'].includes(provider)) throw new Error('Unknown coach provider');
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
  } finally { clearTimeout(timeout); }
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
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(endpoint, { signal: controller.signal });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch (_error) { return res.status(502).json({ error: 'Ollama returned an invalid model list' }); }
    if (!response.ok) return res.status(502).json({ error: data.error || `Ollama model discovery failed (${response.status})` });
    res.json({ models: (data.models || []).map((model) => ({ name: model.name, size: model.size })).filter((model) => model.name) });
  } catch (error) {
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
  try {
    const prompt = `Give one very small chess hint for ${color} to move in this position: ${fen}. You must not state or imply the solution move, move notation, destination square, sequence, or tactical line. The maximum detail allowed is the type of piece to consider. Return only valid JSON exactly like {"piece":"rook"}; piece must be one of pawn, knight, bishop, rook, queen, king, or none. Use none if unsure. Do not include any other text.`;
    const raw = await remoteCoachReply(provider, req.body?.config || {}, prompt, null);
    const json = raw.match(/\{[\s\S]*\}/)?.[0];
    let piece = 'none';
    try {
      const parsed = json ? JSON.parse(json) : {};
      const candidate = String(parsed.piece || '').toLowerCase();
      if (['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'].includes(candidate)) piece = candidate;
    } catch (_error) { /* Invalid model output is replaced with a safe generic hint. */ }
    const hint = piece === 'none' ? 'Look for the piece with the most active options.' : `Take a closer look at your ${piece}.`;
    return res.json({ provider, hint });
  } catch (error) { return res.status(502).json({ provider, error: error.message || 'OpenCoach could not create a clue' }); }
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

  try {
    const [before, after] = await Promise.all([analyze(fen, depth), analyze(position.fen(), depth)]);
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
      explanation = await remoteCoachReply(provider, req.body?.config || {}, prompt, null);
    }
    res.json({ provider, explanation, evidence });
  } catch (error) {
    res.status(503).json({ error: error.message || 'Could not analyze this solution' });
  }
});

app.post('/api/coach', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'question is required' });
  const provider = String(req.body?.provider || 'local').toLowerCase();
  if (provider !== 'local') {
    try { return res.json({ provider, reply: await remoteCoachReply(provider, req.body?.config || {}, question, req.body?.review, req.body?.history) }); }
    catch (error) { return res.status(502).json({ provider, error: error.message || 'Coach request failed' }); }
  }
  const lowered = question.toLowerCase();
  const records = Array.isArray(req.body?.review?.records) ? req.body.review.records : [];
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
  res.json({ provider: 'local', reply });
});

if (require.main === module) {
  const port = Number(process.env.PORT || 5000);
  const host = process.env.HOST || '127.0.0.1';
  app.listen(port, host, () => console.log(`OpenChess Coach API listening on ${host}:${port}`));
  // Retire Stockfish children before exit so they never outlive the API on Windows.
  const shutdownAndExit = () => { shutdown(); process.exit(0); };
  process.once('SIGINT', shutdownAndExit);
  process.once('SIGTERM', shutdownAndExit);
}

module.exports = { app };
