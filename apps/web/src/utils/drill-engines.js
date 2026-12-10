import { Chess } from 'chess.js';

export const EVAL_SYMBOLS = Object.freeze([
  { symbol: '+-', label: 'White is winning', short: 'White winning', minCp: 220, band: '+2.2 or more' },
  { symbol: '±', label: 'White is clearly better', short: 'White clearly better', minCp: 100, band: '+1.0 to +2.2' },
  { symbol: '⩲', label: 'White is slightly better', short: 'White slightly better', minCp: 35, band: '+0.35 to +1.0' },
  { symbol: '=', label: 'Equal position', short: 'Equal', minCp: -35, band: '-0.35 to +0.35' },
  { symbol: '⩱', label: 'Black is slightly better', short: 'Black slightly better', minCp: -100, band: '-1.0 to -0.35' },
  { symbol: '∓', label: 'Black is clearly better', short: 'Black clearly better', minCp: -220, band: '-2.2 to -1.0' },
  { symbol: '-+', label: 'Black is winning', short: 'Black winning', minCp: -Infinity, band: '-2.2 or worse' }
]);

const PIECE_VALUE = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 });
const PIECE_SORT_ORDER = Object.freeze({ q: 0, r: 1, n: 2, b: 3, p: 4, k: 5 });

/**
 * Convert White-perspective centipawns (or mate distance) into a classical
 * chess evaluation symbol (+-, ±, ⩲, =, ⩱, ∓, -+).
 */
export function cpToEvalSymbol(cp, mate = null) {
  if (mate !== null && mate !== undefined && Number.isFinite(Number(mate)) && Number(mate) !== 0) {
    return Number(mate) > 0 ? '+-' : '-+';
  }
  const value = Number(cp);
  if (!Number.isFinite(value)) return '=';
  if (value >= 220) return '+-';
  if (value >= 100) return '±';
  if (value >= 35) return '⩲';
  if (value > -35) return '=';
  if (value > -100) return '⩱';
  if (value > -220) return '∓';
  return '-+';
}

export function formatEvalScore(cp, mate = null) {
  if (mate !== null && mate !== undefined && Number.isFinite(Number(mate)) && Number(mate) !== 0) {
    const n = Number(mate);
    return n > 0 ? `+M${n}` : `-M${Math.abs(n)}`;
  }
  const value = Number(cp);
  if (!Number.isFinite(value)) return '0.00';
  const pawns = value / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

/**
 * Score a user's classical evaluation symbol against Stockfish's symbol.
 */
export function scoreEvalPrediction(userSymbol, sfSymbol) {
  const order = EVAL_SYMBOLS.map((e) => e.symbol);
  const uIdx = order.indexOf(userSymbol);
  const sIdx = order.indexOf(sfSymbol);
  if (uIdx < 0 || sIdx < 0) return { exact: false, distance: 6, points: 0, verdict: 'Missed' };
  const distance = Math.abs(uIdx - sIdx);
  if (distance === 0) return { exact: true, distance: 0, points: 100, verdict: 'Spot on' };
  if (distance === 1) return { exact: false, distance: 1, points: 65, verdict: 'Close (+1 band)' };
  if (distance === 2) return { exact: false, distance: 2, points: 25, verdict: 'Off by 2 bands' };
  return { exact: false, distance, points: 0, verdict: 'Misjudged' };
}

/**
 * Safely flip active color in a FEN (clearing en passant) so Thinking Process
 * Step 1 (Prophylaxis) lets the player execute the opponent's hypothetical
 * follow-up move directly on the board.
 */
export function flipFenTurn(fen) {
  const parts = String(fen || '').trim().split(/\s+/);
  if (parts.length < 4) return fen;
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  const candidate = parts.join(' ');
  try {
    const check = new Chess(candidate);
    // If the side now to move could capture the enemy king, flipping turn is illegal;
    // return original FEN safely.
    if (check.moves().length === 0) return fen;
    return check.fen();
  } catch (_err) {
    return fen;
  }
}

/**
 * Extract all legal forcing moves from a FEN in strict priority order:
 * 1. Checks (and checkmates)
 * 2. Captures
 * 3. Direct Threats (non-capture, non-check moves creating a direct attack on a
 *    higher-value or undefended enemy piece, or promoting/advancing to 7th rank)
 */
export function extractForcingMoves(fen) {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  const side = chess.turn();
  const opp = side === 'w' ? 'b' : 'w';

  const checks = [];
  const captures = [];
  const threats = [];

  for (const move of moves) {
    const uci = `${move.from}${move.to}${move.promotion || ''}`;
    const isCheck = move.san.includes('+') || move.san.includes('#');
    const isCapture = Boolean(move.captured);

    if (isCheck) {
      checks.push({ san: move.san, uci, from: move.from, to: move.to, piece: move.piece, category: 'check' });
      continue;
    }
    if (isCapture) {
      captures.push({ san: move.san, uci, from: move.from, to: move.to, piece: move.piece, category: 'capture' });
      continue;
    }

    // Evaluate whether the quiet move creates a direct tactical threat
    let createsThreat = Boolean(move.promotion);
    if (!createsThreat) {
      try {
        const sim = new Chess(fen);
        sim.move({ from: move.from, to: move.to, promotion: move.promotion });
        const movedPiece = sim.get(move.to);
        const movedVal = PIECE_VALUE[movedPiece?.type || 'p'] || 1;
        // Flip turn back to check what the moved piece now attacks
        const flipped = flipFenTurn(sim.fen());
        if (flipped !== sim.fen()) {
          const probe = new Chess(flipped);
          const followUps = probe.moves({ square: move.to, verbose: true });
          for (const fu of followUps) {
            if (!fu.captured) continue;
            const targetVal = PIECE_VALUE[fu.captured] || 1;
            const targetSquare = fu.to;
            // Threatens a more valuable piece or any undefended non-pawn piece
            const defended = typeof sim.isAttacked === 'function' ? sim.isAttacked(targetSquare, opp) : false;
            if (targetVal > movedVal || (targetVal >= 3 && !defended)) {
              createsThreat = true;
              break;
            }
          }
        }
      } catch (_err) {
        // Ignore probe failures on edge positions
      }
    }

    if (createsThreat) {
      threats.push({ san: move.san, uci, from: move.from, to: move.to, piece: move.piece, category: 'threat' });
    }
  }

  return [...checks, ...captures, ...threats];
}

/**
 * Return all legal moves grouped/sorted cleanly (Queens, Rooks, Knights, Bishops,
 * Pawns, King) for Thinking Process Step 3 candidate selection.
 */
export function listAllLegalMovesSorted(fen) {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  return moves
    .map((m) => ({
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion || ''}`,
      from: m.from,
      to: m.to,
      piece: m.piece
    }))
    .sort((a, b) => {
      const pa = PIECE_SORT_ORDER[a.piece] ?? 9;
      const pb = PIECE_SORT_ORDER[b.piece] ?? 9;
      if (pa !== pb) return pa - pb;
      return a.san.localeCompare(b.san);
    });
}

/**
 * Sample an opponent opening move weighted proportionally to master/elite
 * database game counts so the Opening Trainer mirrors real strong human play.
 */
export function pickWeightedOpeningMove(explorerMoves, rng = Math.random) {
  const valid = (Array.isArray(explorerMoves) ? explorerMoves : [])
    .map((m) => {
      const total = Number(m.total || 0) || (Number(m.white || 0) + Number(m.draws || 0) + Number(m.black || 0));
      return { ...m, total };
    })
    .filter((m) => m.total > 0 && (m.uci || m.san));

  if (!valid.length) return null;
  const sum = valid.reduce((acc, m) => acc + m.total, 0);
  const target = Math.max(0, Math.min(0.999999, Number(rng()))) * sum;
  let cumulative = 0;
  for (const move of valid) {
    cumulative += move.total;
    if (target <= cumulative) {
      return {
        ...move,
        probability: Math.round((move.total / sum) * 1000) / 10
      };
    }
  }
  const last = valid[valid.length - 1];
  return { ...last, probability: Math.round((last.total / sum) * 1000) / 10 };
}

function parseClockSeconds(clkText) {
  const match = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(String(clkText || '').trim());
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function parsePgnHeaders(pgn) {
  const headers = {};
  const regex = /^\[([A-Za-z0-9_]+)\s+"([^"]*)"\]/gm;
  let match;
  while ((match = regex.exec(String(pgn || ''))) !== null) {
    headers[match[1]] = match[2];
  }
  return headers;
}

export function classifyTimeControlBucket(tcHeader = '') {
  const raw = String(tcHeader || '').trim();
  const match = /^(\d+)(?:\+(\d+))?$/.exec(raw);
  if (!match) {
    const lower = raw.toLowerCase();
    if (lower.includes('bullet')) return 'bullet';
    if (lower.includes('blitz')) return 'blitz';
    if (lower.includes('rapid')) return 'rapid';
    if (lower.includes('classic')) return 'classical';
    return 'other';
  }
  const base = Number(match[1]);
  const inc = Number(match[2] || 0);
  const estimated = base + inc * 40;
  if (estimated < 180) return 'bullet';
  if (estimated < 480) return 'blitz';
  if (estimated < 1500) return 'rapid';
  return 'classical';
}

function parsePgnMovesWithClocks(pgn) {
  const body = String(pgn || '')
    .replace(/^\[[^\]]*\]\s*$/gm, ' ')
    .replace(/\([^)]*\)/g, ' ');
  const tokenRegex = /([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|O-O-O[+#]?|O-O[+#]?)(?:\s*\{([^}]*)\})?/g;
  const moves = [];
  let match;
  let ply = 0;
  while ((match = tokenRegex.exec(body)) !== null) {
    const san = match[1];
    const comment = match[2] || '';
    const clkMatch = /\[%clk\s+([^\]]+)\]/.exec(comment);
    const evalMatch = /\[%eval\s+([^\]]+)\]/.exec(comment);
    ply += 1;
    moves.push({
      ply,
      moveNumber: Math.ceil(ply / 2),
      color: ply % 2 === 1 ? 'w' : 'b',
      san,
      clockSec: clkMatch ? parseClockSeconds(clkMatch[1]) : null,
      evalRaw: evalMatch ? evalMatch[1].trim() : null
    });
  }
  return moves;
}

/**
 * Pure Time Management analyzer supporting both Lichess and Chess.com PGNs.
 */
export function analyzeTimeManagement(games, { username = '', timeControl = 'all', limit = 50 } = {}) {
  const lowerUser = String(username || '').trim().toLowerCase();
  const normalizedTc = String(timeControl || 'all').toLowerCase();

  const filtered = (Array.isArray(games) ? games : [])
    .filter((game) => {
      if (!game?.pgn) return false;
      if (normalizedTc === 'all') return true;
      const headers = parsePgnHeaders(game.pgn);
      const bucket = classifyTimeControlBucket(game.timeControl || headers.TimeControl || headers.Event || '');
      return bucket === normalizedTc;
    })
    .slice(0, Math.max(1, Number(limit) || 50));

  let gamesWithClocks = 0;
  let totalMoves = 0;
  let totalSpent = 0;
  const phaseTotals = {
    opening: { count: 0, spent: 0 },
    middlegame: { count: 0, spent: 0 },
    endgame: { count: 0, spent: 0 }
  };
  const buckets = {
    instant: 0, // < 2s
    fast: 0,    // 2-5s
    steady: 0,  // 5-15s
    deep: 0,    // 15-45s
    tank: 0     // 45s+
  };
  let timeTroubleGames = 0;
  let timeTroubleWins = 0;
  let normalClockGames = 0;
  let normalClockWins = 0;
  let flagLosses = 0;
  const tanks = [];
  const perGame = [];

  for (const game of filtered) {
    const headers = parsePgnHeaders(game.pgn);
    const white = String(game.white || headers.White || 'White');
    const black = String(game.black || headers.Black || 'Black');
    const result = String(game.result || headers.Result || '*');
    const tcHeader = String(game.timeControl || headers.TimeControl || '');
    const tcParts = /^(\d+)(?:\+(\d+))?$/.exec(tcHeader);
    const baseSec = tcParts ? Number(tcParts[1]) : null;
    const incSec = tcParts ? Number(tcParts[2] || 0) : 0;

    let playerColor = 'w';
    if (lowerUser) {
      if (black.toLowerCase() === lowerUser) playerColor = 'b';
      else if (white.toLowerCase() === lowerUser) playerColor = 'w';
      else if (black.toLowerCase().includes(lowerUser) && !white.toLowerCase().includes(lowerUser)) playerColor = 'b';
    }

    const moves = parsePgnMovesWithClocks(game.pgn);
    const playerMoves = moves.filter((m) => m.color === playerColor && m.clockSec !== null);
    if (playerMoves.length < 2) continue;
    gamesWithClocks += 1;

    const initialClock = baseSec || playerMoves[0].clockSec;
    const troubleThreshold = Math.min(30, Math.max(10, initialClock * 0.15));
    let prevClock = initialClock;
    let gameSpent = 0;
    let gameCount = 0;
    let minClock = initialClock;

    for (let i = 0; i < playerMoves.length; i += 1) {
      const m = playerMoves[i];
      const spent = Math.max(0, Math.round((prevClock + (i > 0 ? incSec : 0) - m.clockSec) * 10) / 10);
      prevClock = m.clockSec;
      if (m.clockSec < minClock) minClock = m.clockSec;

      totalMoves += 1;
      totalSpent += spent;
      gameSpent += spent;
      gameCount += 1;

      if (m.moveNumber <= 10) {
        phaseTotals.opening.count += 1;
        phaseTotals.opening.spent += spent;
      } else if (m.moveNumber <= 30) {
        phaseTotals.middlegame.count += 1;
        phaseTotals.middlegame.spent += spent;
      } else {
        phaseTotals.endgame.count += 1;
        phaseTotals.endgame.spent += spent;
      }

      if (spent < 2) buckets.instant += 1;
      else if (spent < 5) buckets.fast += 1;
      else if (spent < 15) buckets.steady += 1;
      else if (spent < 45) buckets.deep += 1;
      else buckets.tank += 1;

      if (spent >= 15) {
        tanks.push({
          gameTitle: `${white} vs ${black}`,
          moveNumber: m.moveNumber,
          color: playerColor,
          san: m.san,
          spent,
          remaining: Math.round(m.clockSec),
          opening: headers.Opening || headers.ECO || 'Game'
        });
      }
    }

    const won = (playerColor === 'w' && result === '1-0') || (playerColor === 'b' && result === '0-1');
    const lost = (playerColor === 'w' && result === '0-1') || (playerColor === 'b' && result === '1-0');
    const inTrouble = minClock <= troubleThreshold;
    if (inTrouble) {
      timeTroubleGames += 1;
      if (won) timeTroubleWins += 1;
      if (lost && minClock <= 3) flagLosses += 1;
    } else {
      normalClockGames += 1;
      if (won) normalClockWins += 1;
    }

    perGame.push({
      title: `${white} vs ${black}`,
      result,
      color: playerColor,
      avgSec: gameCount ? Math.round((gameSpent / gameCount) * 10) / 10 : 0,
      minClock: Math.round(minClock),
      inTrouble,
      timeControl: tcHeader || '—',
      moves: gameCount
    });
  }

  const avg = (obj) => (obj.count ? Math.round((obj.spent / obj.count) * 10) / 10 : 0);
  const avgOverall = totalMoves ? Math.round((totalSpent / totalMoves) * 10) / 10 : 0;
  const avgOpening = avg(phaseTotals.opening);
  const avgMiddlegame = avg(phaseTotals.middlegame);
  const avgEndgame = avg(phaseTotals.endgame);
  const timeTroublePct = gamesWithClocks ? Math.round((timeTroubleGames / gamesWithClocks) * 100) : 0;
  const timeTroubleWinPct = timeTroubleGames ? Math.round((timeTroubleWins / timeTroubleGames) * 100) : 0;
  const normalClockWinPct = normalClockGames ? Math.round((normalClockWins / normalClockGames) * 100) : 0;

  const insights = [];
  if (gamesWithClocks === 0) {
    insights.push('No [%clk] clock timestamps were found in this game sample.');
  } else {
    if (avgOpening > avgMiddlegame && avgOpening > 6) {
      insights.push(`You spend ${avgOpening}s/move in the opening (more than ${avgMiddlegame}s in the middlegame) — drilling repertoire lines will bank extra calculation time.`);
    } else if (avgOpening <= 4 && avgMiddlegame > 0) {
      insights.push(`Clean opening pace (${avgOpening}s/move) saves time for middlegame calculation (${avgMiddlegame}s/move).`);
    }
    if (timeTroublePct >= 40) {
      insights.push(`Time trouble appears in ${timeTroublePct}% of your games (winrate drops from ${normalClockWinPct}% to ${timeTroubleWinPct}% under low clock).`);
    } else {
      insights.push(`Healthy clock discipline: time trouble occurs in ${timeTroublePct}% of games.`);
    }
    if (buckets.tank > 0) {
      insights.push(`${buckets.tank} deep tank${buckets.tank === 1 ? '' : 's'} (45s+) detected — set a hard cap of 15% of remaining clock on non-forcing decisions.`);
    }
  }

  return {
    gamesScanned: filtered.length,
    gamesWithClocks,
    totalMoves,
    avgOverall,
    avgOpening,
    avgMiddlegame,
    avgEndgame,
    timeTroubleGames,
    timeTroublePct,
    timeTroubleWinPct,
    normalClockWinPct,
    flagLosses,
    buckets,
    slowestMoves: tanks.sort((a, b) => b.spent - a.spent).slice(0, 6),
    perGame: perGame.slice(0, 12),
    insights
  };
}

/**
 * Pure Opening Weakness Finder for Lichess, Chess.com, or OTB player games.
 */
export function analyzeOpeningWeaknesses(games, { username = '', colorFilter = 'both' } = {}) {
  const lowerUser = String(username || '').trim().toLowerCase();
  const buckets = new Map();

  for (const game of Array.isArray(games) ? games : []) {
    if (!game?.pgn) continue;
    const headers = parsePgnHeaders(game.pgn);
    const white = String(game.white || headers.White || '');
    const black = String(game.black || headers.Black || '');
    const result = String(game.result || headers.Result || '*');

    let side = 'w';
    if (lowerUser) {
      const wMatch = white.toLowerCase().includes(lowerUser);
      const bMatch = black.toLowerCase().includes(lowerUser);
      if (bMatch && !wMatch) side = 'b';
      else if (wMatch) side = 'w';
      else continue;
    }

    if (colorFilter !== 'both' && side !== colorFilter) continue;

    const eco = String(game.eco || headers.ECO || 'A00').trim();
    const opening = String(game.opening || headers.Opening || `ECO ${eco}`).split(':')[0].trim();
    const key = `${side}:${eco}:${opening}`;

    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        side,
        eco,
        opening,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        shortLosses: 0,
        totalPlies: 0,
        samplePgn: game.pgn
      });
    }

    const row = buckets.get(key);
    row.games += 1;
    const moves = parsePgnMovesWithClocks(game.pgn);
    row.totalPlies += moves.length;

    const won = (side === 'w' && result === '1-0') || (side === 'b' && result === '0-1');
    const lost = (side === 'w' && result === '0-1') || (side === 'b' && result === '1-0');
    if (won) row.wins += 1;
    else if (lost) {
      row.losses += 1;
      if (moves.length <= 50) row.shortLosses += 1;
    } else if (result === '1/2-1/2') {
      row.draws += 1;
    }
  }

  const allLines = [...buckets.values()].map((row) => {
    const scorePct = row.games ? Math.round(((row.wins + row.draws * 0.5) / row.games) * 100) : 0;
    const avgMoves = row.games ? Math.round(row.totalPlies / row.games / 2) : 0;
    const severity =
      scorePct <= 35 && row.losses >= 1
        ? 'critical'
        : scorePct < 50
          ? 'warning'
          : 'solid';
    const advice =
      row.shortLosses >= 1
        ? `${row.shortLosses} quick defeat${row.shortLosses === 1 ? '' : 's'} under 25 moves — check move-order traps before move 12.`
        : scorePct < 45
          ? `Scoring ${scorePct}% as ${row.side === 'w' ? 'White' : 'Black'} — review model GM games in ${row.eco} to fix the middlegame plan.`
          : `Solid ${scorePct}% score (${row.wins}W-${row.draws}D-${row.losses}L).`;
    return { ...row, scorePct, avgMoves, severity, advice };
  });

  const weaknesses = [...allLines]
    .filter((line) => line.losses > 0)
    .sort((a, b) => (a.scorePct - b.scorePct) || (b.losses - a.losses) || (b.games - a.games));

  const strengths = [...allLines]
    .filter((line) => line.scorePct >= 55)
    .sort((a, b) => (b.scorePct - a.scorePct) || (b.games - a.games));

  return {
    totalLines: allLines.length,
    totalGames: allLines.reduce((acc, r) => acc + r.games, 0),
    weaknesses: weaknesses.slice(0, 12),
    strengths: strengths.slice(0, 6),
    allLines: allLines.sort((a, b) => b.games - a.games)
  };
}

/**
 * Rank Grandmasters / players with the most games and positive winrate in a
 * given opening position & color (for Opening Models).
 */
export function rankOpeningModels(records, { color = 'w' } = {}) {
  const byPlayer = new Map();
  for (const rec of Array.isArray(records) ? records : []) {
    const player = color === 'w' ? rec.white : rec.black;
    if (!player) continue;
    const name = String(player).trim();
    if (!name) continue;
    if (!byPlayer.has(name)) {
      byPlayer.set(name, {
        player: name,
        title: rec.title || (color === 'w' ? rec.whiteTitle : rec.blackTitle) || 'GM',
        rating: Number(color === 'w' ? rec.whiteRating : rec.blackRating) || Number(rec.rating) || 2650,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        sampleTitle: rec.sampleTitle || `${rec.white} vs ${rec.black}`,
        year: rec.year || ''
      });
    }
    const row = byPlayer.get(name);
    const weight = Math.max(1, Number(rec.games) || 1);
    if (rec.wins !== undefined && rec.losses !== undefined) {
      row.games += weight;
      row.wins += Number(rec.wins || 0);
      row.draws += Number(rec.draws || 0);
      row.losses += Number(rec.losses || 0);
    } else {
      row.games += 1;
      const res = String(rec.result || '*');
      const won = (color === 'w' && res === '1-0') || (color === 'b' && res === '0-1');
      const lost = (color === 'w' && res === '0-1') || (color === 'b' && res === '1-0');
      if (won) row.wins += 1;
      else if (lost) row.losses += 1;
      else row.draws += 1;
    }
  }

  return [...byPlayer.values()]
    .map((row) => ({
      ...row,
      scorePct: row.games ? Math.round(((row.wins + row.draws * 0.5) / row.games) * 100) : 0,
      winPct: row.games ? Math.round((row.wins / row.games) * 100) : 0
    }))
    .filter((row) => row.scorePct >= 50)
    .sort((a, b) => (b.games - a.games) || (b.scorePct - a.scorePct));
}

/**
 * Extract blunder grid cards from locally reviewed games (and annotated PGNs)
 * for the Blunder Fix Visual Grid.
 */
export function extractBlunderGridEntries(library = [], { username = '' } = {}) {
  const lowerUser = String(username || '').trim().toLowerCase();
  const entries = [];
  const seen = new Set();

  for (const item of Array.isArray(library) ? library : []) {
    const rev = item?.review;
    if (!rev || !Array.isArray(rev.records)) continue;
    const white = String(rev.headers?.White || 'White');
    const black = String(rev.headers?.Black || 'Black');
    const title = item.title || `${white} vs ${black}`;

    for (const rec of rev.records) {
      const type = rec?.classification?.type;
      if (type !== 'blunder' && type !== 'miss' && type !== 'mistake') continue;
      if (lowerUser) {
        const moverName = rec.color === 'b' ? black : white;
        if (!moverName.toLowerCase().includes(lowerUser)) continue;
      }
      if (!rec.prevFen || !rec.classification?.bestMoveUci) continue;
      const key = `${rec.prevFen}|${rec.uci}`;
      if (seen.has(key)) continue;
      seen.add(key);

      entries.push({
        id: key,
        puzzleKey: key,
        title,
        source: title,
        platform: item.importSource || 'local',
        fen: rec.prevFen,
        prevFen: rec.prevFen,
        color: rec.color === 'b' ? 'b' : 'w',
        moveNumber: rec.moveNumber || Math.ceil((rec.ply || 1) / 2),
        playedSan: rec.san,
        playedUci: rec.uci,
        bestSan: rec.classification.bestMove || rec.classification.bestMoveUci,
        bestUci: rec.classification.bestMoveUci,
        answerUci: rec.classification.bestMoveUci,
        type,
        evalDrop: Number(rec.classification.winDrop || 0),
        beforeCp: rec.classification.beforeCp,
        afterCp: rec.classification.afterCp
      });
    }
  }

  return entries.sort((a, b) => {
    const rank = (t) => (t === 'blunder' ? 0 : t === 'miss' ? 1 : 2);
    return (rank(a.type) - rank(b.type)) || (b.evalDrop - a.evalDrop);
  });
}

/**
 * Compute detailed per-endgame-type statistics across solved drills and bank items.
 */
export function computeEndgameTypeStats(bank = [], solvedMap = {}) {
  const types = [
    { id: 'pawn', label: 'Pawn & Opposition', description: 'Key squares, opposition, breakthroughs, and races' },
    { id: 'rook', label: 'Rook Endgames', description: 'Lucena bridges, cutoffs, 7th-rank activity, and skewers' },
    { id: 'minor', label: 'Minor Pieces', description: 'Knight forks, good vs bad bishops, and stalemate traps' },
    { id: 'queen', label: 'Queen & Promotion', description: 'Tempo checks, perpetual avoidance, and pawn escorts' },
    { id: 'conversion', label: 'Conversion Technique', description: 'Simplifying material edges cleanly without counterplay' }
  ];

  return types.map((type) => {
    const items = bank.filter((item) => (item.category || 'conversion') === type.id);
    const solved = items.filter((item) => Boolean(solvedMap?.[item.puzzleKey])).length;
    const total = items.length;
    const avgRating = total
      ? Math.round(items.reduce((sum, item) => sum + Number(item.rating || 1350), 0) / total)
      : 1350;
    const masteryPct = total ? Math.round((solved / total) * 100) : 0;
    return { ...type, total, solved, avgRating, masteryPct };
  });
}
