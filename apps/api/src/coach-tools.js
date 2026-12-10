'use strict';

const { Chess } = require('chess.js');
const { classifyMove } = require('@openchesscoach/core');
const { analyzeRecordTacticalThreat } = require('./tactical-analyzer');
const {
  fetchTitledGmDirectory,
  filterEcoEntries,
  getDatabaseStats,
  loadEcoOpeningDatabase,
  queryOfflinePuzzles
} = require('./training-databases');

const MAX_TOOL_ROUNDS = 6;
const MAX_TOOL_CALLS_PER_TURN = 12;
const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/i;
const FEN_IN_TEXT_RE = /\b([rnbqkpRNBQKP1-8]{1,8}(?:\/[rnbqkpRNBQKP1-8]{1,8}){7}\s+[wb]\s+(?:-|K?Q?k?q?)\s+(?:-|[a-h][36])(?:\s+\d+\s+\d+)?)\b/;

const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 });
const PIECE_NAMES = Object.freeze({ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' });

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function validateFen(fen) {
  if (typeof fen !== 'string') return { ok: false, error: 'FEN must be a string.' };
  const trimmed = fen.trim();
  if (!trimmed || trimmed.length > 120 || /[\r\n]/.test(trimmed)) {
    return { ok: false, error: 'FEN is empty, multiline, or exceeds 120 characters.' };
  }
  try {
    const chess = new Chess(trimmed);
    return { ok: true, fen: trimmed, chess };
  } catch (_error) {
    return { ok: false, error: 'Invalid FEN string.' };
  }
}

function isBlockedRemoteIp(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === '0.0.0.0' || host === '169.254.169.254' || host === 'metadata.google.internal') return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 0) return true;
  }
  return false;
}

function validateCoachEndpointUrl(rawUrl, defaultUrl) {
  const baseUrl = String(rawUrl || defaultUrl || '').trim();
  if (baseUrl.length > 500) throw new Error('Coach endpoint URL is too long');
  let base;
  try {
    base = new URL(baseUrl);
  } catch (_error) {
    throw new Error('Enter a valid coach endpoint URL');
  }
  const localHost = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && localHost)) {
    throw new Error('Coach endpoints must use HTTPS, except for localhost');
  }
  if (!localHost && isBlockedRemoteIp(base.hostname)) {
    throw new Error('Coach endpoint host is not permitted');
  }
  return base;
}

function pvUciToSan(startFen, pvStringOrArray, maxMoves = 8) {
  const tokens = Array.isArray(pvStringOrArray)
    ? pvStringOrArray
    : String(pvStringOrArray || '').trim().split(/\s+/);
  const out = [];
  let board;
  try {
    board = new Chess(startFen);
  } catch (_error) {
    return out;
  }
  for (const tok of tokens.slice(0, maxMoves)) {
    const clean = String(tok || '').trim().toLowerCase();
    if (!UCI_MOVE_RE.test(clean)) break;
    try {
      const moved = board.move({
        from: clean.slice(0, 2),
        to: clean.slice(2, 4),
        ...(clean.length === 5 ? { promotion: clean[4] } : {})
      });
      if (!moved) break;
      out.push(moved.san);
    } catch (_error) {
      break;
    }
  }
  return out;
}

function terminalEvaluation(fen, depth) {
  try {
    const board = new Chess(fen);
    if (!board.isGameOver()) return null;
    if (board.isCheckmate()) {
      const rawCp = board.turn() === 'w' ? -10000 : 10000;
      return {
        rawCp,
        score: '#M0',
        bestMoveUci: '(none)',
        bestMove: '(none)',
        alternatives: [],
        depth,
        engineName: 'Terminal'
      };
    }
    return {
      rawCp: 0,
      score: '0.00',
      bestMoveUci: '(none)',
      bestMove: '(none)',
      alternatives: [],
      depth,
      engineName: 'Terminal'
    };
  } catch (_error) {
    return null;
  }
}

function applySanOrUciMove(chess, rawMove) {
  const input = String(rawMove || '').trim();
  if (!input || input.length > 16) return null;
  // Try UCI first if it matches exact UCI syntax
  if (UCI_MOVE_RE.test(input)) {
    try {
      const clean = input.toLowerCase();
      const moved = chess.move({
        from: clean.slice(0, 2),
        to: clean.slice(2, 4),
        ...(clean.length === 5 ? { promotion: clean[4] } : {})
      });
      if (moved) return moved;
    } catch (_error) {
      // Fall through to SAN parse
    }
  }
  try {
    return chess.move(input, { strict: false });
  } catch (_error) {
    return null;
  }
}

const TOOL_SPECS = Object.freeze([
  {
    name: 'stockfish_analyze_position',
    label: 'Stockfish Engine',
    description: 'Run the local Stockfish chess engine on a FEN position to get exact centipawn/mate evaluation, the best move (SAN and UCI), and up to 3 top continuation lines. Always call this before making any evaluation or best-move claim.',
    parameters: {
      type: 'object',
      properties: {
        fen: { type: 'string', description: 'Valid FEN string of the chess position to analyze.' },
        depth: { type: 'integer', description: 'Search depth between 6 and 18 (default 14).' },
        multiPv: { type: 'integer', description: 'Number of top candidate lines from 1 to 3 (default 3).' }
      },
      required: ['fen']
    }
  },
  {
    name: 'classify_chess_move',
    label: 'Move Classifier',
    description: 'Run OpenChessCoach’s official Move Classifier (backed by Stockfish before/after evaluation and tactical threat detection) on a candidate move (SAN like "Nf3" or UCI like "g1f3") from a given FEN. Returns exact move quality (brilliant, great, best, excellent, good, inaccuracy, mistake, miss, blunder), win-probability drop, centipawn swing, and best alternative.',
    parameters: {
      type: 'object',
      properties: {
        fen: { type: 'string', description: 'Valid FEN string BEFORE the move is played.' },
        move: { type: 'string', description: 'Move in SAN (e.g. "Qxh7+", "Nf3", "O-O") or UCI (e.g. "d1h5", "g1f3").' },
        depth: { type: 'integer', description: 'Stockfish search depth between 6 and 16 (default 12).' },
        playerElo: { type: 'integer', description: 'Optional player Elo rating for move classification scaling.' }
      },
      required: ['fen', 'move']
    }
  },
  {
    name: 'inspect_position_tactics',
    label: 'Tactical Analyzer',
    description: 'Deterministically inspect a FEN position using chess rules: exact piece locations, material balance, hanging (undefended & attacked) pieces, legal checks, legal captures, promotions, and legal moves. Always call this before claiming a piece is hanging, attacked, or that a move is legal.',
    parameters: {
      type: 'object',
      properties: {
        fen: { type: 'string', description: 'Valid FEN string to inspect.' }
      },
      required: ['fen']
    }
  },
  {
    name: 'inspect_reviewed_game',
    label: 'Game Review Evidence',
    description: 'Inspect the user’s currently loaded reviewed game. Returns game headers, White/Black accuracy, opening, move classification counts, and specific moves (with exact prevFen, fen, SAN, Stockfish bestMove, winDrop, beforeCp, afterCp). Use this to look up any move number or find blunders/mistakes/brilliants.',
    parameters: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          enum: ['critical', 'all', 'blunder', 'mistake', 'miss', 'inaccuracy', 'brilliant', 'great', 'best'],
          description: 'Filter moves by category (default "critical" returns blunders, mistakes, and misses sorted by winDrop).'
        },
        moveNumber: { type: 'integer', description: 'Optional exact move number to inspect (e.g. 14).' },
        color: { type: 'string', enum: ['w', 'b'], description: 'Optional side filter ("w" or "b").' },
        limit: { type: 'integer', description: 'Maximum number of moves to return (1 to 20, default 12).' }
      }
    }
  },
  {
    name: 'search_opening_database',
    label: 'ECO Opening DB',
    description: 'Search OpenChessCoach’s offline 3,865-line ECO opening database by opening name, ECO code (e.g. "B90", "C50"), or move text (e.g. "1. e4 c5").',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Opening name or move text to search (e.g. "Caro-Kann", "Sicilian Najdorf", "e4 c6").' },
        eco: { type: 'string', description: 'Optional ECO code prefix (e.g. "B12", "C65").' },
        limit: { type: 'integer', description: 'Max entries to return (1 to 10, default 6).' }
      }
    }
  },
  {
    name: 'query_training_puzzles',
    label: 'Offline Puzzle DB',
    description: 'Query OpenChessCoach’s offline 1,521-puzzle Lichess CC0 database by tactical theme (e.g. fork, pin, backRankMate, endgame, deflection, skewer, hangingPiece, sacrifice) and optional rating band.',
    parameters: {
      type: 'object',
      properties: {
        theme: { type: 'string', description: 'Tactical theme (default "mix").' },
        minRating: { type: 'integer', description: 'Optional minimum puzzle rating.' },
        maxRating: { type: 'integer', description: 'Optional maximum puzzle rating.' },
        count: { type: 'integer', description: 'Number of puzzles to return (1 to 6, default 3).' }
      }
    }
  },
  {
    name: 'search_gm_database',
    label: 'GM Directory & DB Stats',
    description: 'Search OpenChessCoach’s titled Grandmaster directory (1,750+ titled players) and inspect available training database sizes.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional player username or name substring.' },
        limit: { type: 'integer', description: 'Max players to return (1 to 10, default 6).' }
      }
    }
  }
]);

const OPENAI_TOOL_SCHEMAS = TOOL_SPECS.map((spec) => ({
  type: 'function',
  function: {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters
  }
}));

const TOOL_LABELS = Object.fromEntries(TOOL_SPECS.map((spec) => [spec.name, spec.label]));

const COACH_GROUNDED_SYSTEM_PROMPT = [
  'You are OpenCoach, a practical, precise chess coach with direct access to real chess analysis tools: Stockfish (`stockfish_analyze_position`), OpenChessCoach’s official Move Classifier (`classify_chess_move`), the deterministic Tactical Board Analyzer (`inspect_position_tactics`), Reviewed Game Evidence (`inspect_reviewed_game`), the ECO Opening Database (`search_opening_database`), the Offline Puzzle Bank (`query_training_puzzles`), and the GM Directory (`search_gm_database`).',
  'GROUNDING RULES (MANDATORY):',
  '1. NEVER guess or invent chess evaluations, best moves, piece locations, or move legality from memory. ALWAYS call the appropriate tool first.',
  '2. When the user asks about a specific move, alternative ("what if I played X?"), or position FEN, call `inspect_position_tactics` and/or `stockfish_analyze_position` / `classify_chess_move` before answering.',
  '3. When the user asks about their reviewed game, call `inspect_reviewed_game` to get exact move numbers, FENs, win-drop percentages, and Stockfish best moves.',
  '4. Report exact numbers and SAN lines returned by the tools (e.g., "+1.85", "blunder, 24.3% win drop", "best move: Rd8+"). If a tool returns an error or illegal move, state that honestly.',
  '5. Keep answers concise, clear, and actionable for a chess player.'
].join('\n');

function summarizeToolArgs(name, args) {
  if (!args || typeof args !== 'object') return '';
  if (name === 'stockfish_analyze_position') {
    return `depth ${clampInt(args.depth, 6, 18, 14)} · MultiPV ${clampInt(args.multiPv, 1, 3, 3)}`;
  }
  if (name === 'classify_chess_move') {
    return args.move ? `move ${String(args.move).slice(0, 12)}` : 'candidate move';
  }
  if (name === 'inspect_position_tactics') return 'board geometry & tactics';
  if (name === 'inspect_reviewed_game') {
    if (args.moveNumber) return `move ${args.moveNumber}${args.color === 'b' ? '...' : '.'}`;
    return args.filter ? `filter: ${args.filter}` : 'critical moves';
  }
  if (name === 'search_opening_database') {
    return [args.eco, args.query].filter(Boolean).join(' ') || 'ECO lookup';
  }
  if (name === 'query_training_puzzles') {
    return args.theme ? `theme: ${args.theme}` : 'tactics sample';
  }
  if (name === 'search_gm_database') {
    return args.query ? `query: ${args.query}` : 'GM directory';
  }
  return '';
}

function summarizeToolResult(name, result) {
  if (!result || typeof result !== 'object') return 'Done';
  if (result.error) return String(result.error).slice(0, 120);
  if (name === 'stockfish_analyze_position') {
    return `${result.score || '—'} · best ${result.bestMoveSan || result.bestMoveUci || '—'} (d${result.depth || '?'})`;
  }
  if (name === 'classify_chess_move') {
    if (result.legal === false) return `Illegal move: ${result.move || ''}`;
    const type = result.classification?.type || 'evaluated';
    const drop = Number(result.classification?.winDrop);
    const dropStr = Number.isFinite(drop) && drop > 0 ? ` · -${drop.toFixed(1)}% win` : '';
    return `${result.san}: ${type}${dropStr} (best: ${result.classification?.bestMoveSan || result.classification?.bestMoveUci || '—'})`;
  }
  if (name === 'inspect_position_tactics') {
    return `${result.sideToMove} to move · ${result.legalMoveCount} legal · ${result.hangingPieces?.length || 0} hanging`;
  }
  if (name === 'inspect_reviewed_game') {
    if (!result.loaded) return 'No reviewed game loaded';
    return `${result.matches?.length || 0} moves inspected (${result.totalPlies} plies)`;
  }
  if (name === 'search_opening_database') {
    return `${result.matches?.length || 0} ECO lines found`;
  }
  if (name === 'query_training_puzzles') {
    return `${result.puzzles?.length || 0} puzzles matched`;
  }
  if (name === 'search_gm_database') {
    return `${result.players?.length || 0} titled GMs`;
  }
  return 'Verified';
}

async function executeCoachTool(name, rawArgs, context = {}) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const { analyzeFn, review = null, signal = null } = context;

  if (name === 'stockfish_analyze_position') {
    const check = validateFen(args.fen);
    if (!check.ok) return { ok: false, error: check.error };
    const depth = clampInt(args.depth, 6, 18, 14);
    const multiPv = clampInt(args.multiPv, 1, 3, 3);
    const terminal = terminalEvaluation(check.fen, depth);
    if (terminal) {
      return {
        ok: true,
        fen: check.fen,
        sideToMove: check.chess.turn() === 'w' ? 'White' : 'Black',
        depth,
        score: terminal.score,
        rawCp: terminal.rawCp,
        bestMoveUci: null,
        bestMoveSan: null,
        gameOver: true,
        topLines: []
      };
    }
    if (typeof analyzeFn !== 'function') {
      return { ok: false, error: 'Stockfish engine is not available in this environment.' };
    }
    try {
      const res = await analyzeFn(check.fen, depth, undefined, signal, multiPv);
      const bestMoveUci = res?.bestMoveUci || null;
      const bestSanList = bestMoveUci ? pvUciToSan(check.fen, [bestMoveUci], 1) : [];
      const rawLines = Array.isArray(res?.alternatives) && res.alternatives.length
        ? res.alternatives
        : [{
          rank: 1,
          score: res?.score,
          rawCp: res?.rawCp,
          mate: res?.mate ?? null,
          bestMoveUci,
          pv: res?.pv || bestMoveUci || ''
        }];
      const topLines = rawLines.slice(0, multiPv).map((line, idx) => {
        const lineUci = line.bestMoveUci || (String(line.pv || '').trim().split(/\s+/)[0] || '');
        const sanMoves = pvUciToSan(check.fen, line.pv || lineUci, 8);
        return {
          rank: Number(line.rank) || idx + 1,
          score: line.score || null,
          rawCp: Number.isFinite(Number(line.rawCp)) ? Number(line.rawCp) : null,
          mate: line.mate ?? null,
          bestMoveUci: lineUci || null,
          bestMoveSan: sanMoves[0] || null,
          lineSan: sanMoves.join(' ')
        };
      });
      return {
        ok: true,
        fen: check.fen,
        sideToMove: check.chess.turn() === 'w' ? 'White' : 'Black',
        depth: Number(res?.depth || depth),
        score: res?.score || topLines[0]?.score || null,
        rawCp: Number.isFinite(Number(res?.rawCp)) ? Number(res.rawCp) : null,
        mate: res?.mate ?? null,
        bestMoveUci,
        bestMoveSan: bestSanList[0] || topLines[0]?.bestMoveSan || null,
        topLines
      };
    } catch (error) {
      return { ok: false, error: `Stockfish analysis failed: ${error?.message || 'engine error'}` };
    }
  }

  if (name === 'classify_chess_move') {
    const check = validateFen(args.fen);
    if (!check.ok) return { ok: false, error: check.error };
    const chess = new Chess(check.fen);
    const moved = applySanOrUciMove(chess, args.move);
    if (!moved) {
      return {
        ok: true,
        legal: false,
        move: String(args.move || ''),
        error: `"${String(args.move || '')}" is not a legal move in this position.`,
        sideToMove: check.chess.turn() === 'w' ? 'White' : 'Black',
        sampleLegalMoves: check.chess.moves().slice(0, 30)
      };
    }
    const depth = clampInt(args.depth, 6, 16, 12);
    const uci = `${moved.from}${moved.to}${moved.promotion || ''}`.toLowerCase();
    const fenAfter = chess.fen();
    if (typeof analyzeFn !== 'function') {
      return { ok: false, error: 'Stockfish engine is not available to classify this move.' };
    }
    try {
      const beforePromise = terminalEvaluation(check.fen, depth)
        ? Promise.resolve(terminalEvaluation(check.fen, depth))
        : analyzeFn(check.fen, depth, undefined, signal, 3);
      const afterPromise = terminalEvaluation(fenAfter, depth)
        ? Promise.resolve(terminalEvaluation(fenAfter, depth))
        : analyzeFn(fenAfter, depth, undefined, signal, 1);
      const [before, after] = await Promise.all([beforePromise, afterPromise]);

      const record = {
        ply: 1,
        moveNumber: Number(check.fen.split(/\s+/)[5]) || 1,
        color: moved.color,
        san: moved.san,
        uci,
        from: moved.from,
        to: moved.to,
        piece: moved.piece,
        captured: moved.captured || null,
        promotion: moved.promotion || null,
        prevFen: check.fen,
        fen: fenAfter,
        ...(Number.isFinite(Number(args.playerElo)) ? { playerElo: Number(args.playerElo) } : {})
      };
      const classification = classifyMove(record, 0, [record], before, after);
      const bestMoveUci = classification?.bestMoveUci || before?.bestMoveUci || null;
      const bestMoveSan = classification?.bestMove || (bestMoveUci ? pvUciToSan(check.fen, [bestMoveUci], 1)[0] : null);
      const threat = analyzeRecordTacticalThreat({
        ...record,
        engineBefore: before,
        engineAfter: after,
        classification
      });
      return {
        ok: true,
        legal: true,
        san: moved.san,
        uci,
        side: moved.color === 'w' ? 'White' : 'Black',
        depth,
        beforeScore: before?.score || null,
        afterScore: after?.score || null,
        resultingFen: fenAfter,
        givesCheck: chess.inCheck(),
        givesCheckmate: chess.isCheckmate(),
        classification: {
          type: classification?.type || 'good',
          winDrop: Number.isFinite(Number(classification?.winDrop)) ? Number(Number(classification.winDrop).toFixed(1)) : 0,
          beforeCp: classification?.beforeCp ?? before?.rawCp ?? null,
          afterCp: classification?.afterCp ?? after?.rawCp ?? null,
          bestMoveUci,
          bestMoveSan
        },
        tacticalThreat: threat
      };
    } catch (error) {
      return { ok: false, error: `Move classification failed: ${error?.message || 'engine error'}` };
    }
  }

  if (name === 'inspect_position_tactics') {
    const check = validateFen(args.fen);
    if (!check.ok) return { ok: false, error: check.error };
    const chess = check.chess;
    const pieces = { white: [], black: [] };
    let whiteMat = 0;
    let blackMat = 0;
    const hangingPieces = [];

    for (const row of chess.board()) {
      for (const piece of row) {
        if (!piece) continue;
        const label = `${piece.type.toUpperCase()}@${piece.square}`;
        if (piece.color === 'w') {
          pieces.white.push(label);
          whiteMat += PIECE_VALUES[piece.type] || 0;
        } else {
          pieces.black.push(label);
          blackMat += PIECE_VALUES[piece.type] || 0;
        }
        if (piece.type !== 'k' && typeof chess.isAttacked === 'function') {
          const enemy = piece.color === 'w' ? 'b' : 'w';
          const attacked = chess.isAttacked(piece.square, enemy);
          const defended = chess.isAttacked(piece.square, piece.color);
          if (attacked && !defended) {
            hangingPieces.push({
              color: piece.color === 'w' ? 'White' : 'Black',
              piece: PIECE_NAMES[piece.type],
              square: piece.square
            });
          }
        }
      }
    }

    const legalVerbose = chess.moves({ verbose: true });
    const checks = legalVerbose.filter((m) => m.san.includes('+') || m.san.includes('#')).map((m) => m.san);
    const captures = legalVerbose.filter((m) => Boolean(m.captured)).map((m) => m.san);
    const promotions = legalVerbose.filter((m) => Boolean(m.promotion)).map((m) => m.san);

    return {
      ok: true,
      fen: check.fen,
      sideToMove: chess.turn() === 'w' ? 'White' : 'Black',
      inCheck: chess.inCheck(),
      isCheckmate: chess.isCheckmate(),
      isStalemate: chess.isStalemate(),
      isDraw: chess.isDraw(),
      material: {
        white: whiteMat,
        black: blackMat,
        balanceForWhite: whiteMat - blackMat
      },
      pieces,
      hangingPieces,
      forcingMoves: {
        checks: checks.slice(0, 15),
        captures: captures.slice(0, 15),
        promotions: promotions.slice(0, 10)
      },
      legalMoveCount: legalVerbose.length,
      sampleLegalMoves: legalVerbose.map((m) => m.san).slice(0, 40)
    };
  }

  if (name === 'inspect_reviewed_game') {
    const records = Array.isArray(review?.records) ? review.records : [];
    if (!records.length) {
      return { ok: true, loaded: false, message: 'No reviewed game is currently loaded in Coach Chat.' };
    }
    const filter = String(args.filter || 'critical').toLowerCase();
    const moveNumber = Number.isInteger(Number(args.moveNumber)) && Number(args.moveNumber) > 0
      ? Number(args.moveNumber)
      : null;
    const color = args.color === 'w' || args.color === 'b' ? args.color : null;
    const limit = clampInt(args.limit, 1, 20, 12);

    const counts = records.reduce((acc, rec) => {
      const t = rec.classification?.type || 'unknown';
      acc[t] = (acc[t] || 0) + 1;
      return acc;
    }, {});

    let filtered = records;
    if (moveNumber !== null) {
      filtered = filtered.filter((rec) => Number(rec.moveNumber) === moveNumber);
    }
    if (color) {
      filtered = filtered.filter((rec) => rec.color === color);
    }
    if (moveNumber === null && filter !== 'all') {
      if (filter === 'critical') {
        filtered = filtered
          .filter((rec) => ['blunder', 'mistake', 'miss'].includes(rec.classification?.type))
          .sort((a, b) => Number(b.classification?.winDrop || 0) - Number(a.classification?.winDrop || 0));
      } else {
        filtered = filtered.filter((rec) => rec.classification?.type === filter);
      }
    }

    const matches = filtered.slice(0, limit).map((rec) => ({
      move: `${rec.moveNumber}${rec.color === 'w' ? '.' : '...'} ${rec.san}`,
      moveNumber: rec.moveNumber,
      color: rec.color,
      san: rec.san,
      uci: rec.uci || null,
      classification: rec.classification?.type || null,
      bestMove: rec.classification?.bestMove || rec.classification?.bestMoveUci || null,
      winDrop: rec.classification?.winDrop ?? null,
      beforeCp: rec.classification?.beforeCp ?? null,
      afterCp: rec.classification?.afterCp ?? null,
      prevFen: rec.prevFen || null,
      fen: rec.fen || null
    }));

    return {
      ok: true,
      loaded: true,
      players: `${review?.headers?.White || 'White'} vs ${review?.headers?.Black || 'Black'}`,
      result: review?.headers?.Result || 'unknown',
      opening: review?.opening?.name || review?.headers?.Opening || null,
      summaries: review?.summaries || {},
      totalPlies: records.length,
      classificationCounts: counts,
      matches
    };
  }

  if (name === 'search_opening_database') {
    const loaded = await loadEcoOpeningDatabase({ signal });
    const entries = Array.isArray(loaded?.entries) ? loaded.entries : [];
    const limit = clampInt(args.limit, 1, 10, 6);
    const filtered = filterEcoEntries(entries, {
      query: String(args.query || ''),
      eco: String(args.eco || ''),
      limit
    });
    const matches = Array.isArray(filtered?.entries) ? filtered.entries : [];
    return {
      ok: true,
      catalogSize: entries.length,
      totalMatching: Number(filtered?.total || matches.length),
      matches: matches.map((entry) => ({
        eco: entry.eco,
        name: entry.name,
        moves: entry.pgn || entry.moves || '',
        fen: entry.fen || null
      }))
    };
  }

  if (name === 'query_training_puzzles') {
    const count = clampInt(args.count, 1, 6, 3);
    const minRating = Number.isFinite(Number(args.minRating)) ? Number(args.minRating) : undefined;
    const maxRating = Number.isFinite(Number(args.maxRating)) ? Number(args.maxRating) : undefined;
    const res = queryOfflinePuzzles({
      theme: String(args.theme || 'mix'),
      count,
      minRating,
      maxRating
    });
    return {
      ok: true,
      catalogSize: res.catalogSize,
      totalMatching: res.totalMatching,
      puzzles: (res.puzzles || []).map((p) => ({
        id: p.id,
        rating: p.rating,
        themes: p.themes,
        fen: p.fen,
        solutionUci: p.solution
      }))
    };
  }

  if (name === 'search_gm_database') {
    const limit = clampInt(args.limit, 1, 10, 6);
    const query = String(args.query || '').trim().toLowerCase();
    const [rosterRes, stats] = await Promise.all([
      fetchTitledGmDirectory({ signal }).catch(() => ({ players: [], total: 0 })),
      Promise.resolve(getDatabaseStats())
    ]);
    const list = Array.isArray(rosterRes?.players) ? rosterRes.players : [];
    const matched = query
      ? list.filter((p) => String(p.username || p.name || p).toLowerCase().includes(query)).slice(0, limit)
      : list.slice(0, limit);
    return {
      ok: true,
      totalPlayers: rosterRes?.total || list.length,
      players: matched,
      databases: stats
    };
  }

  return { ok: false, error: `Unknown tool "${name}".` };
}

async function buildPreGroundedEvidence(question, review, context) {
  const toolCalls = [];
  const evidenceParts = [];

  const fenMatch = String(question || '').match(FEN_IN_TEXT_RE);
  if (fenMatch && fenMatch[1]) {
    const fen = fenMatch[1].trim();
    const tactics = await executeCoachTool('inspect_position_tactics', { fen }, context);
    toolCalls.push({
      name: 'inspect_position_tactics',
      label: TOOL_LABELS.inspect_position_tactics,
      args: 'detected FEN',
      summary: summarizeToolResult('inspect_position_tactics', tactics),
      ok: Boolean(tactics.ok)
    });
    const engine = await executeCoachTool('stockfish_analyze_position', { fen, depth: 14, multiPv: 3 }, context);
    toolCalls.push({
      name: 'stockfish_analyze_position',
      label: TOOL_LABELS.stockfish_analyze_position,
      args: 'depth 14 · MultiPV 3',
      summary: summarizeToolResult('stockfish_analyze_position', engine),
      ok: Boolean(engine.ok)
    });
    evidenceParts.push(`Position inspection:\n${JSON.stringify({ tactics, engine })}`);
  }

  if (Array.isArray(review?.records) && review.records.length > 0) {
    const gameData = await executeCoachTool('inspect_reviewed_game', { filter: 'critical', limit: 10 }, context);
    toolCalls.push({
      name: 'inspect_reviewed_game',
      label: TOOL_LABELS.inspect_reviewed_game,
      args: 'critical moves',
      summary: summarizeToolResult('inspect_reviewed_game', gameData),
      ok: Boolean(gameData.ok)
    });
    evidenceParts.push(`Reviewed game evidence:\n${JSON.stringify(gameData)}`);
  }

  return {
    toolCalls,
    evidenceText: evidenceParts.join('\n\n')
  };
}

function buildInitialMessages(question, review, history) {
  const sourceRecords = Array.isArray(review?.records) ? review.records : [];
  const criticalCount = sourceRecords.filter((r) => ['blunder', 'mistake', 'miss'].includes(r.classification?.type)).length;
  const reviewHeader = sourceRecords.length
    ? `A reviewed game is loaded: ${review?.headers?.White || 'White'} vs ${review?.headers?.Black || 'Black'} (${review?.headers?.Result || '*'}, ${sourceRecords.length} plies, ${criticalCount} critical errors, White accuracy ${review?.summaries?.w?.accuracy ?? '—'}%, Black accuracy ${review?.summaries?.b?.accuracy ?? '—'}%). Call inspect_reviewed_game to read exact moves and FENs.`
    : 'No reviewed game is currently attached, though the user may ask general chess questions, provide a FEN, or query openings/puzzles.';

  const safeHistory = (Array.isArray(history) ? history : [])
    .slice(-12)
    .filter((item) => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string')
    .map((item) => ({ role: item.role, content: item.content.slice(0, 4000) }));

  return [
    { role: 'system', content: `${COACH_GROUNDED_SYSTEM_PROMPT}\n\nContext: ${reviewHeader}` },
    ...safeHistory,
    { role: 'user', content: question }
  ];
}

function parseToolArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_error) {
      return {};
    }
  }
  return {};
}

async function runToolCallingCoach({
  provider,
  config = {},
  question,
  review = null,
  history = [],
  analyzeFn = null,
  signal = null,
  fetchImpl = globalThis.fetch
}) {
  const cleanProvider = String(provider || 'local').toLowerCase();
  const base = validateCoachEndpointUrl(
    config.baseUrl,
    cleanProvider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1'
  );
  const model = String(config.model || (cleanProvider === 'ollama' ? 'llama3.2' : '')).trim();
  if (!model) throw new Error('Choose a model in Settings first');

  let endpoint;
  const headers = { 'Content-Type': 'application/json' };
  if (cleanProvider === 'ollama') {
    const pathname = base.pathname.replace(/\/+$/, '');
    endpoint = pathname.endsWith('/api/chat')
      ? `${base.origin}${pathname}`
      : `${base.origin}${pathname.endsWith('/api') ? pathname : `${pathname}/api`}/chat`;
  } else if (cleanProvider === 'cloud') {
    const apiKey = String(config.apiKey || '').trim();
    if (!apiKey) throw new Error('Add your cloud API key in Settings');
    const pathname = base.pathname.replace(/\/+$/, '');
    endpoint = `${base.origin}${pathname.endsWith('/chat/completions') ? pathname : `${pathname}/chat/completions`}`;
    headers.Authorization = `Bearer ${apiKey}`;
  } else {
    throw new Error('Unknown coach provider');
  }

  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });
  if (signal?.aborted) controller.abort();
  const timeout = setTimeout(() => controller.abort(), 90000);
  timeout.unref?.();

  const toolContext = { analyzeFn, review, signal: controller.signal };
  const recordedToolCalls = [];
  let totalCallsExecuted = 0;

  const callUpstream = async (messages, includeTools) => {
    const payload = cleanProvider === 'ollama'
      ? {
        model,
        messages,
        stream: false,
        options: { num_predict: 800 },
        ...(includeTools ? { tools: OPENAI_TOOL_SCHEMAS } : {})
      }
      : {
        model,
        messages,
        temperature: 0.4,
        max_tokens: 800,
        ...(includeTools ? { tools: OPENAI_TOOL_SCHEMAS, tool_choice: 'auto' } : {})
      };

    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const text = await response.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_error) {
      throw new Error(`Coach returned an invalid response (${response.status})`);
    }
    return { ok: response.ok, status: response.status, data };
  };

  try {
    const messages = buildInitialMessages(question, review, history);
    let toolsSupported = true;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const res = await callUpstream(messages, toolsSupported);

      // Graceful fallback for weak/legacy endpoints that reject native `tools`
      if (!res.ok && toolsSupported && (res.status === 400 || res.status === 422)) {
        const errText = String(res.data?.error?.message || res.data?.error || '').toLowerCase();
        if (errText.includes('tool') || errText.includes('function') || errText.includes('unsupported') || round === 0) {
          toolsSupported = false;
          const preGrounded = await buildPreGroundedEvidence(question, review, toolContext);
          recordedToolCalls.push(...preGrounded.toolCalls);
          const fallbackMessages = [...messages];
          if (preGrounded.evidenceText) {
            fallbackMessages.splice(1, 0, {
              role: 'user',
              content: `Verified tool evidence from Stockfish & OpenChessCoach (base your answer strictly on these facts):\n${preGrounded.evidenceText}`
            });
          }
          const retry = await callUpstream(fallbackMessages, false);
          if (!retry.ok) {
            throw new Error(retry.data?.error?.message || retry.data?.error || `Coach request failed (${retry.status})`);
          }
          const reply = cleanProvider === 'ollama'
            ? retry.data?.message?.content
            : retry.data?.choices?.[0]?.message?.content;
          if (!reply) throw new Error('Coach returned an empty response');
          return { reply: String(reply).trim(), toolCalls: recordedToolCalls };
        }
      }

      if (!res.ok) {
        throw new Error(res.data?.error?.message || res.data?.error || `Coach request failed (${res.status})`);
      }

      const assistantMsg = cleanProvider === 'ollama'
        ? res.data?.message
        : res.data?.choices?.[0]?.message;

      const requestedCalls = Array.isArray(assistantMsg?.tool_calls) ? assistantMsg.tool_calls : [];

      if (requestedCalls.length === 0 || totalCallsExecuted >= MAX_TOOL_CALLS_PER_TURN) {
        const finalText = String(assistantMsg?.content || '').trim();
        if (!finalText) throw new Error('Coach returned an empty response');
        return { reply: finalText, toolCalls: recordedToolCalls };
      }

      // Append the assistant's tool_calls message to the conversation
      messages.push({
        role: 'assistant',
        content: assistantMsg?.content || '',
        tool_calls: requestedCalls
      });

      // Execute each requested tool call deterministically on the server
      for (const call of requestedCalls) {
        if (totalCallsExecuted >= MAX_TOOL_CALLS_PER_TURN) break;
        totalCallsExecuted += 1;
        const toolName = String(call?.function?.name || call?.name || '').trim();
        const toolArgs = parseToolArgs(call?.function?.arguments ?? call?.arguments);
        const toolResult = await executeCoachTool(toolName, toolArgs, toolContext);

        recordedToolCalls.push({
          name: toolName,
          label: TOOL_LABELS[toolName] || toolName,
          args: summarizeToolArgs(toolName, toolArgs),
          summary: summarizeToolResult(toolName, toolResult),
          ok: Boolean(toolResult?.ok)
        });

        const toolMessage = cleanProvider === 'ollama'
          ? { role: 'tool', content: JSON.stringify(toolResult) }
          : {
            role: 'tool',
            tool_call_id: String(call?.id || `call_${totalCallsExecuted}`),
            name: toolName,
            content: JSON.stringify(toolResult)
          };
        messages.push(toolMessage);
      }
    }

    // If tool budget exhausted, ask once more without tools for the final synthesis
    const finalRes = await callUpstream(messages, false);
    if (!finalRes.ok) {
      throw new Error(finalRes.data?.error?.message || finalRes.data?.error || `Coach request failed (${finalRes.status})`);
    }
    const finalReply = cleanProvider === 'ollama'
      ? finalRes.data?.message?.content
      : finalRes.data?.choices?.[0]?.message?.content;
    if (!finalReply) throw new Error('Coach returned an empty response');
    return { reply: String(finalReply).trim(), toolCalls: recordedToolCalls };
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Coach request timed out after 90 seconds');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

module.exports = {
  COACH_GROUNDED_SYSTEM_PROMPT,
  FEN_IN_TEXT_RE,
  MAX_TOOL_CALLS_PER_TURN,
  MAX_TOOL_ROUNDS,
  OPENAI_TOOL_SCHEMAS,
  TOOL_LABELS,
  TOOL_SPECS,
  buildPreGroundedEvidence,
  executeCoachTool,
  isBlockedRemoteIp,
  runToolCallingCoach,
  summarizeToolArgs,
  summarizeToolResult,
  validateCoachEndpointUrl,
  validateFen
};
