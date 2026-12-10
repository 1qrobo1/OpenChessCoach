// Server-side loaders, parsers, offline snapshots, and in-memory TTL caches for
// chess training databases:
// 1) Separate local Offline Lichess CC0 Puzzle Database (1,500+ verified puzzles)
// 2) Unlimited Online Lichess CC0 Puzzle Dataset (6.15M+ puzzles via HF Datasets Server)
// 3) Lichess CC0 Chess Openings ECO Database (3,865 named lines A00-E99, offline + online)
// 4) Full Titled Grandmaster Directory (1,600+ GMs) & Live GM Public Games (Chess.com)
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Chess } = require('chess.js');

const ALLOWED_PUZZLE_THEMES = new Set([
  'mix',
  'endgame',
  'pawnEndgame',
  'rookEndgame',
  'bishopEndgame',
  'knightEndgame',
  'minorEndgame',
  'queenEndgame',
  'queenRookEndgame',
  'quietMove',
  'mate',
  'mateIn1',
  'mateIn2',
  'mateIn3',
  'fork',
  'pin',
  'skewer',
  'sacrifice',
  'deflection',
  'discoveredAttack',
  'trappedPiece',
  'hangingPiece',
  'crushing',
  'advantage',
  'defensiveMove',
  'zugzwang',
  'opening',
  'middlegame',
  'master',
  'superGM'
]);

const ECO_VOLUMES = ['a', 'b', 'c', 'd', 'e'];
const ECO_BASE_URL = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const HF_PUZZLES_BASE = 'https://datasets-server.huggingface.co';
const ONLINE_PUZZLE_CATALOG_SIZE = 6157341;
const ECO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PUZZLE_CACHE_TTL_MS = 5 * 60 * 1000;
const GM_CACHE_TTL_MS = 15 * 60 * 1000;
const GM_ROSTER_TTL_MS = 24 * 60 * 60 * 1000;

const DATA_DIR = path.resolve(__dirname, '../data');
const OFFLINE_PUZZLES_PATH = path.join(DATA_DIR, 'offline-puzzles.json');
const OFFLINE_ECO_PATH = path.join(DATA_DIR, 'offline-eco.json');

let offlinePuzzlesCache = null;
let offlineEcoCache = null;
let ecoCache = { loadedAt: 0, entries: null, source: '' };
let gmRosterCache = { loadedAt: 0, players: null };
const puzzleCache = new Map();
const gmGamesCache = new Map();

function normalizePuzzleTheme(rawTheme) {
  const cleaned = String(rawTheme || 'mix').trim();
  return ALLOWED_PUZZLE_THEMES.has(cleaned) ? cleaned : 'mix';
}

function loadOfflinePuzzleDatabase() {
  if (offlinePuzzlesCache) return offlinePuzzlesCache;
  try {
    const raw = JSON.parse(fs.readFileSync(OFFLINE_PUZZLES_PATH, 'utf8'));
    const rows = Array.isArray(raw?.puzzles) ? raw.puzzles : [];
    offlinePuzzlesCache = {
      source: raw?.source || 'Offline Lichess CC0 Puzzle Database',
      count: rows.length,
      rows
    };
  } catch (_error) {
    offlinePuzzlesCache = { source: 'Offline Lichess CC0 Puzzle Database', count: 0, rows: [] };
  }
  return offlinePuzzlesCache;
}

function loadOfflineEcoSnapshot() {
  if (offlineEcoCache) return offlineEcoCache;
  try {
    const raw = JSON.parse(fs.readFileSync(OFFLINE_ECO_PATH, 'utf8'));
    const rows = Array.isArray(raw?.entries) ? raw.entries : [];
    offlineEcoCache = rows
      .filter((r) => Array.isArray(r) && r.length >= 3)
      .map(([eco, name, pgn]) => {
        const moveTokens = String(pgn || '').replace(/\d+\.+/g, '').trim().split(/\s+/).filter(Boolean);
        return {
          id: `${eco}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80),
          eco: String(eco).trim(),
          name: String(name).trim(),
          pgn: String(pgn).trim(),
          plyCount: moveTokens.length
        };
      });
  } catch (_error) {
    offlineEcoCache = [];
  }
  return offlineEcoCache;
}

function convertLichessFenRowToPayload(row, sourceLabel) {
  try {
    let id;
    let fenBeforeSetup;
    let movesStr;
    let rating;
    let themes;
    if (Array.isArray(row)) {
      [id, fenBeforeSetup, movesStr, rating, themes] = row;
    } else {
      id = row?.PuzzleId || row?.id;
      fenBeforeSetup = row?.FEN || row?.fen;
      movesStr = row?.Moves || row?.moves;
      rating = row?.Rating ?? row?.rating ?? 1500;
      themes = Array.isArray(row?.Themes)
        ? row.Themes
        : typeof row?.Themes === 'string'
          ? row.Themes.split(/\s+/).filter(Boolean)
          : Array.isArray(row?.themes)
            ? row.themes
            : [];
    }
    if (!id || !fenBeforeSetup || !movesStr) return null;
    const moves = String(movesStr).trim().split(/\s+/).filter(Boolean);
    if (moves.length < 2) return null;

    const chess = new Chess(fenBeforeSetup);
    const setupUci = moves[0].toLowerCase();
    const setupMove = chess.move({
      from: setupUci.slice(0, 2),
      to: setupUci.slice(2, 4),
      ...(setupUci[4] ? { promotion: setupUci[4] } : {})
    });
    if (!setupMove) return null;
    const prevFen = chess.fen();
    const solution = moves.slice(1).map((m) => m.toLowerCase());

    // Validate the full solution line is legal from prevFen
    const verify = new Chess(prevFen);
    for (const uci of solution) {
      const m = verify.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
      if (!m) return null;
    }

    return {
      puzzle: {
        id: String(id),
        fen: prevFen,
        setupUci,
        setupSan: setupMove.san,
        rating: Number(rating) || 1500,
        themes: Array.isArray(themes) ? themes : [],
        solution
      },
      source: sourceLabel || 'Lichess CC0 Puzzle Bank'
    };
  } catch (_error) {
    return null;
  }
}

function themeMatchesOfflineRow(themes, requestedTheme) {
  if (!requestedTheme || requestedTheme === 'mix') return true;
  const lower = (Array.isArray(themes) ? themes : []).map((t) => String(t).toLowerCase());
  const target = String(requestedTheme).toLowerCase();
  if (target === 'minorendgame') {
    return lower.some((t) => t.includes('bishopendgame') || t.includes('knightendgame'));
  }
  if (target === 'mate') {
    return lower.some((t) => t.includes('mate'));
  }
  if (target === 'quietmove') {
    return lower.some((t) => t.includes('quiet') || t.includes('zugzwang') || t.includes('defensive'));
  }
  if (target === 'fork') {
    return lower.some((t) => t.includes('fork') || t.includes('pin') || t.includes('discovered') || t.includes('trapped') || t.includes('sacrifice'));
  }
  return lower.some((t) => t === target || t.includes(target));
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function queryOfflinePuzzles({ count = 24, theme = 'mix', minRating = 0, maxRating = 3500 } = {}) {
  const db = loadOfflinePuzzleDatabase();
  const normalizedTheme = normalizePuzzleTheme(theme);
  const limit = Math.max(1, Math.min(60, Number(count) || 24));
  const minR = Number.isFinite(Number(minRating)) ? Number(minRating) : 0;
  const maxR = Number.isFinite(Number(maxRating)) ? Number(maxRating) : 3500;

  let matched = db.rows.filter((row) => {
    const rating = Number(row[3]) || 1500;
    if (rating < minR || rating > maxR) return false;
    return themeMatchesOfflineRow(row[4], normalizedTheme);
  });

  if (matched.length < Math.min(6, limit)) {
    // Relax rating filter first if band was too narrow
    matched = db.rows.filter((row) => themeMatchesOfflineRow(row[4], normalizedTheme));
  }
  if (!matched.length) matched = db.rows;

  const pool = shuffleInPlace([...matched]);
  const puzzles = [];
  for (const row of pool) {
    if (puzzles.length >= limit) break;
    const converted = convertLichessFenRowToPayload(row, 'Offline Lichess CC0 Bank');
    if (converted) puzzles.push(converted);
  }

  return {
    source: `Offline Lichess CC0 Database (${db.count.toLocaleString()} puzzles)`,
    mode: 'offline',
    theme: normalizedTheme,
    catalogSize: db.count,
    totalMatching: matched.length,
    puzzles
  };
}

async function fetchOnlineDatasetPuzzles({ count = 24, theme = 'mix', signal } = {}) {
  const normalizedTheme = normalizePuzzleTheme(theme);
  const limit = Math.max(1, Math.min(50, Number(count) || 24));
  const fetchLength = Math.min(60, Math.max(limit + 8, 24));

  const queryForTheme = {
    mix: '',
    endgame: 'endgame',
    pawnEndgame: 'pawnEndgame',
    rookEndgame: 'rookEndgame',
    bishopEndgame: 'bishopEndgame',
    knightEndgame: 'knightEndgame',
    minorEndgame: 'bishopEndgame',
    queenEndgame: 'queenEndgame',
    quietMove: 'quietMove',
    mate: 'mateIn2',
    mateIn1: 'mateIn1',
    mateIn2: 'mateIn2',
    mateIn3: 'mateIn3',
    fork: 'fork',
    pin: 'pin',
    skewer: 'skewer',
    sacrifice: 'sacrifice',
    discoveredAttack: 'discoveredAttack',
    trappedPiece: 'trappedPiece',
    crushing: 'crushing',
    opening: 'opening'
  }[normalizedTheme] ?? normalizedTheme;

  let url;
  if (!queryForTheme) {
    // Random slice across the 6.15M dataset so every "New set" delivers completely fresh puzzles
    const randomOffset = Math.floor(Math.random() * 500000);
    url = `${HF_PUZZLES_BASE}/rows?dataset=Lichess/chess-puzzles&config=default&split=train&offset=${randomOffset}&length=${fetchLength}`;
  } else {
    const randomOffset = Math.floor(Math.random() * 400);
    url = `${HF_PUZZLES_BASE}/search?dataset=Lichess/chess-puzzles&config=default&split=train&query=${encodeURIComponent(queryForTheme)}&offset=${randomOffset}&length=${fetchLength}`;
  }

  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'OpenChessCoach/0.1 (chess tactics training)' },
    signal
  });
  const text = await res.text();
  let data;
  let parsed = false;
  try { data = text ? JSON.parse(text) : {}; parsed = true; } catch (_error) { parsed = false; }
  if (!res.ok) {
    const detail = parsed && typeof data?.error === 'string'
      ? `: ${data.error}`
      : parsed && data?.error?.message
        ? `: ${data.error.message}`
        : '';
    throw new Error(`Online puzzle service returned HTTP ${res.status}${detail}`);
  }
  if (!parsed) throw new Error('Online puzzle service returned a non-JSON response');
  const rows = Array.isArray(data?.rows) ? data.rows.map((item) => item?.row).filter(Boolean) : [];
  const puzzles = [];
  for (const row of rows) {
    if (puzzles.length >= limit) break;
    const converted = convertLichessFenRowToPayload(row, 'Lichess CC0 Online Database (6.15M)');
    if (converted) puzzles.push(converted);
  }
  if (!puzzles.length) throw new Error('Online puzzle dataset returned no playable positions');

  return {
    source: `Lichess CC0 Online Database (${ONLINE_PUZZLE_CATALOG_SIZE.toLocaleString()} puzzles)`,
    mode: 'online',
    theme: normalizedTheme,
    catalogSize: ONLINE_PUZZLE_CATALOG_SIZE,
    totalMatching: Number(data?.num_rows_total) || ONLINE_PUZZLE_CATALOG_SIZE,
    puzzles
  };
}

function parseEcoTsv(tsvText) {
  const entries = [];
  const lines = String(tsvText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith('eco\t')) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const eco = parts[0].trim();
    const name = parts[1].trim();
    const pgn = parts[2].trim();
    if (!eco || !name || !pgn) continue;
    const moveTokens = pgn.replace(/\d+\.+/g, '').trim().split(/\s+/).filter(Boolean);
    entries.push({
      id: `${eco}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80),
      eco,
      name,
      pgn,
      plyCount: moveTokens.length
    });
  }
  return entries;
}

function filterEcoEntries(entries, { query = '', eco = '', limit = 40 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const ecoFilter = String(eco || '').trim().toUpperCase();
  const maxItems = Math.max(1, Math.min(100, Number(limit) || 40));

  const filtered = (Array.isArray(entries) ? entries : []).filter((entry) => {
    if (ecoFilter && !entry.eco.toUpperCase().startsWith(ecoFilter)) return false;
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q)
      || entry.eco.toLowerCase().includes(q)
      || entry.pgn.toLowerCase().includes(q)
    );
  });

  if (q) {
    filtered.sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return b.plyCount - a.plyCount;
    });
  }

  return {
    total: filtered.length,
    entries: filtered.slice(0, maxItems)
  };
}

async function loadEcoOpeningDatabase({ fallbackBook = [], signal } = {}) {
  const now = Date.now();
  if (ecoCache.entries && now - ecoCache.loadedAt < ECO_CACHE_TTL_MS) {
    return { entries: ecoCache.entries, source: ecoCache.source };
  }

  // First check bundled full 3,865-line offline snapshot so ECO DB is instant & offline-ready
  const offlineSnapshot = loadOfflineEcoSnapshot();
  if (offlineSnapshot.length > 1000) {
    ecoCache = {
      loadedAt: now,
      entries: offlineSnapshot,
      source: 'Lichess CC0 Chess Openings ECO Database (3,865 lines · offline-ready)'
    };
    return { entries: offlineSnapshot, source: ecoCache.source };
  }

  try {
    const texts = await Promise.all(
      ECO_VOLUMES.map(async (vol) => {
        const res = await fetch(`${ECO_BASE_URL}/${vol}.tsv`, {
          headers: { Accept: 'text/plain', 'User-Agent': 'OpenChessCoach/0.1' },
          signal
        });
        if (!res.ok) throw new Error(`ECO volume ${vol} returned ${res.status}`);
        return res.text();
      })
    );
    const parsed = texts.flatMap((text) => parseEcoTsv(text));
    if (parsed.length > 100) {
      ecoCache = {
        loadedAt: now,
        entries: parsed,
        source: 'Lichess CC0 Chess Openings ECO Database'
      };
      return { entries: parsed, source: ecoCache.source };
    }
  } catch (_error) {
    // Fall back to local OPENING_BOOK below when offline.
  }

  const fallbackEntries = (Array.isArray(fallbackBook) ? fallbackBook : []).map(([name, moves, variation], idx) => {
    const tokens = String(moves || '').trim().split(/\s+/).filter(Boolean);
    const pgn = tokens
      .map((san, i) => (i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ${san}` : san))
      .join(' ');
    return {
      id: `local-eco-${idx}`,
      eco: 'ECO',
      name: variation ? `${name}: ${variation}` : name,
      pgn,
      plyCount: tokens.length
    };
  });
  return { entries: fallbackEntries, source: 'Built-in Opening Book (offline fallback)' };
}

async function fetchTitledGmDirectory({ query = '', limit = 30, signal } = {}) {
  const now = Date.now();
  let players = gmRosterCache.players;
  if (!players || now - gmRosterCache.loadedAt >= GM_ROSTER_TTL_MS) {
    const res = await fetch('https://api.chess.com/pub/titled/GM', {
      headers: { Accept: 'application/json', 'User-Agent': 'OpenChessCoach/0.1 (GM directory)' },
      signal
    });
    if (!res.ok) throw new Error(`Chess.com titled GM directory returned HTTP ${res.status}`);
    const data = await res.json();
    players = Array.isArray(data?.players) ? data.players : [];
    if (players.length) {
      gmRosterCache = { loadedAt: now, players };
    }
  }
  const q = String(query || '').trim().toLowerCase();
  const maxItems = Math.max(1, Math.min(100, Number(limit) || 30));
  const matched = q ? players.filter((u) => u.toLowerCase().includes(q)) : players;
  return {
    source: 'Chess.com Titled Grandmaster Directory',
    catalogSize: players.length,
    total: matched.length,
    players: matched.slice(0, maxItems)
  };
}

function stripPgnClocksAndComments(pgn) {
  return String(pgn || '')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPgnHeader(pgn, tag) {
  const match = new RegExp(`^\\[${tag}\\s+"([^"]*)"\\]`, 'm').exec(String(pgn || ''));
  return match ? match[1].trim() : '';
}

function cleanChesscomGameForGuessing(game, targetPlayer) {
  if (!game?.pgn || (game.rules && game.rules !== 'chess')) return null;
  const rawPgn = String(game.pgn);
  const movetext = rawPgn
    .replace(/^\[[^\]]*\]\s*$/gm, '')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\d+\.\.\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const moveCount = (movetext.match(/\b\d+\./g) || []).length;
  if (moveCount < 16 || moveCount > 90) return null;

  const white = game.white?.username || extractPgnHeader(rawPgn, 'White') || 'White';
  const black = game.black?.username || extractPgnHeader(rawPgn, 'Black') || 'Black';
  const lowerTarget = String(targetPlayer || '').toLowerCase();
  const playSide = black.toLowerCase() === lowerTarget ? 'b' : 'w';
  const result = game.white?.result === 'win'
    ? '1-0'
    : game.black?.result === 'win'
      ? '0-1'
      : '1/2-1/2';
  const ecoUrl = extractPgnHeader(rawPgn, 'ECOUrl');
  const openingFromUrl = ecoUrl
    ? decodeURIComponent(ecoUrl.split('/').pop() || '').replace(/-/g, ' ').trim()
    : '';
  const eco = extractPgnHeader(rawPgn, 'ECO') || 'GM';
  const dateStr = extractPgnHeader(rawPgn, 'UTCDate') || extractPgnHeader(rawPgn, 'Date') || '';
  const year = Number(dateStr.slice(0, 4)) || new Date().getFullYear();

  return {
    id: `live-gm-${String(game.url || '').split('/').pop() || Date.now().toString(36)}`,
    title: `${white} vs ${black}`,
    white,
    black,
    result,
    eco,
    opening: openingFromUrl || extractPgnHeader(rawPgn, 'Opening') || `ECO ${eco}`,
    event: `Chess.com ${game.time_class || 'master'} game`,
    year,
    playSide,
    difficulty: 'GM',
    theme: `${game.time_class || 'Live'} GM game · ${moveCount} moves`,
    url: game.url || '',
    source: 'live-chesscom',
    pgn: stripPgnClocksAndComments(movetext)
  };
}

async function fetchLiveGmGames(player, { max = 12, signal } = {}) {
  const username = String(player || 'magnuscarlsen').trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,32}$/.test(username)) {
    throw new Error('Invalid grandmaster username');
  }
  const limit = Math.max(1, Math.min(24, Number(max) || 12));
  const cacheKey = `${username}:${limit}`;
  const cached = gmGamesCache.get(cacheKey);
  if (cached && Date.now() - cached.loadedAt < GM_CACHE_TTL_MS) {
    return cached.payload;
  }

  const headers = {
    Accept: 'application/json',
    'User-Agent': 'OpenChessCoach/0.1 (GM move trainer)'
  };
  const archRes = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`, {
    headers,
    signal
  });
  if (!archRes.ok) throw new Error(`Could not load archives for ${username} (HTTP ${archRes.status})`);
  const archJson = await archRes.json();
  const archives = Array.isArray(archJson?.archives) ? archJson.archives.slice(-4).reverse() : [];
  if (!archives.length) throw new Error(`No public archives found for ${username}`);

  const collected = [];
  const seen = new Set();
  for (const url of archives) {
    if (collected.length >= limit) break;
    const monthRes = await fetch(url, { headers, signal });
    if (!monthRes.ok) continue;
    const monthJson = await monthRes.json();
    const rawGames = (Array.isArray(monthJson?.games) ? monthJson.games : [])
      .filter((g) => g && (!g.rules || g.rules === 'chess'))
      .sort((a, b) => {
        const weight = (tc) => (tc === 'classical' || tc === 'daily' ? 3 : tc === 'rapid' ? 2 : tc === 'blitz' ? 1 : 0);
        const diff = weight(b.time_class) - weight(a.time_class);
        return diff !== 0 ? diff : (Number(b.end_time) || 0) - (Number(a.end_time) || 0);
      });
    for (const g of rawGames) {
      if (collected.length >= limit) break;
      const cleaned = cleanChesscomGameForGuessing(g, username);
      if (!cleaned || seen.has(cleaned.id)) continue;
      seen.add(cleaned.id);
      collected.push(cleaned);
    }
  }

  const payload = {
    player: username,
    source: 'Chess.com Public GM Archives',
    games: collected
  };
  gmGamesCache.set(cacheKey, { loadedAt: Date.now(), payload });
  return payload;
}

function getCachedPuzzles(cacheKey) {
  const entry = puzzleCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.loadedAt > PUZZLE_CACHE_TTL_MS) {
    puzzleCache.delete(cacheKey);
    return null;
  }
  return entry.payload;
}

function setCachedPuzzles(cacheKey, payload) {
  puzzleCache.set(cacheKey, { loadedAt: Date.now(), payload });
  if (puzzleCache.size > 40) {
    puzzleCache.delete(puzzleCache.keys().next().value);
  }
}

function getDatabaseStats() {
  const offline = loadOfflinePuzzleDatabase();
  const offlineEco = loadOfflineEcoSnapshot();
  return {
    offlinePuzzles: offline.count,
    onlinePuzzles: ONLINE_PUZZLE_CATALOG_SIZE,
    ecoOpenings: offlineEco.length || 3865,
    titledGms: gmRosterCache.players?.length || 1600
  };
}

module.exports = {
  ALLOWED_PUZZLE_THEMES,
  ONLINE_PUZZLE_CATALOG_SIZE,
  cleanChesscomGameForGuessing,
  convertLichessFenRowToPayload,
  fetchLiveGmGames,
  fetchOnlineDatasetPuzzles,
  fetchTitledGmDirectory,
  filterEcoEntries,
  getCachedPuzzles,
  getDatabaseStats,
  loadEcoOpeningDatabase,
  loadOfflineEcoSnapshot,
  loadOfflinePuzzleDatabase,
  normalizePuzzleTheme,
  parseEcoTsv,
  queryOfflinePuzzles,
  setCachedPuzzles
};
