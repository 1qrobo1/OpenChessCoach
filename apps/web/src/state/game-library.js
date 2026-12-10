import core from '@openchesscoach/core';
import { pgnKeyFromParsed } from './library.js';

const { OPENING_BOOK, replayPgn, toAnnotatedPgn } = core;

// Games are separate from completed reviews. A game can exist here before it
// has ever been sent to the engine; a saved review stays in the existing
// `openchesscoach.library` store and is joined by its normalized PGN key.
export const GAMES_STORAGE_KEY = 'openchesscoach.games';
export const GAMES_SYNC_KEY = 'openchesscoach.gameSync';
export const GAMES_MAX_STORED = 4000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function providerLabel(provider) {
  const id = normalizeProvider(provider);
  if (id === 'chesscom') return 'Chess.com';
  if (id === 'lichess') return 'Lichess';
  return 'PGN';
}

export function normalizeProvider(value) {
  const provider = String(value || '').trim().toLowerCase().replace(/\./g, '');
  if (provider === 'chesscom' || provider === 'chess.com') return 'chesscom';
  if (provider === 'lichess' || provider === 'lichess.org') return 'lichess';
  return 'pgn';
}

export function accountDisplayName(account) {
  if (!account) return '';
  const username = String(account.username || '').trim();
  const label = String(account.label || '').trim();
  // makeAccount() used to default label to the username. That is not an
  // intentional label, so never surface it in the games list.
  if (label && label.toLowerCase() !== username.toLowerCase()) return label;
  if (account.tag === 'primary') return 'Primary';
  if (account.tag === 'alt') return 'Alt';
  if (account.tag === 'other') return 'Other';
  return providerLabel(account.provider);
}

export function externalIdFrom(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const parts = url.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  } catch (_error) {
    return raw.replace(/^.*[/#]/, '');
  }
}

export function providerGameUrl(provider, externalId, explicitUrl = '') {
  const id = String(externalId || '').trim();
  const rawUrl = String(explicitUrl || '').trim();
  try {
    if (rawUrl) {
      const url = new URL(rawUrl);
      const host = url.hostname.replace(/^www\./, '');
      const expected = normalizeProvider(provider);
      if (expected === 'chesscom' && host === 'chess.com') return url.toString();
      if (expected === 'lichess' && host === 'lichess.org') return url.toString();
    }
  } catch (_error) { /* Derive a provider URL from the id instead. */ }
  if (!id) return '';
  if (normalizeProvider(provider) === 'chesscom') return `https://www.chess.com/game/live/${encodeURIComponent(id)}`;
  if (normalizeProvider(provider) === 'lichess') return `https://lichess.org/${encodeURIComponent(id)}`;
  return '';
}

function readHeader(pgn, name) {
  const match = String(pgn || '').match(new RegExp(`^\\s*\\[${name}\\s+"((?:[^"\\\\]|\\\\.)*)"\\]`, 'mi'));
  return match ? match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\') : '';
}

/**
 * Split a text file into individual PGN game chunks. A new game starts at a
 * header line only after the previous chunk has movetext, so header blocks and
 * comments are never mistaken for a game boundary.
 */
export function splitPgnGames(text) {
  const source = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!source) return [];
  const games = [];
  let current = '';
  let hasMovetext = false;
  for (const line of source.split('\n')) {
    const header = /^\s*\[[A-Za-z0-9_]+\s+"/.test(line);
    if (header && hasMovetext) {
      if (current.trim()) games.push(current.trim());
      current = '';
      hasMovetext = false;
    }
    current += `${line}\n`;
    if (!header && line.trim() && !line.trim().startsWith('%')) hasMovetext = true;
  }
  if (current.trim()) games.push(current.trim());
  return games;
}

function normalizeResult(value) {
  const result = String(value || '').trim();
  if (result === '1-0' || result === '0-1' || result === '1/2-1/2' || result === '½-½') return result === '½-½' ? '1/2-1/2' : result;
  return '*';
}

function parsePlayedDate(headers, fallback, explicitEndTime = null) {
  const explicit = Number(explicitEndTime);
  if (Number.isFinite(explicit) && explicit > 946684800000) {
    const dt = new Date(explicit);
    if (!Number.isNaN(dt.getTime())) {
      return {
        playedAt: explicit,
        dateLabel: `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`
      };
    }
  }
  const rawDate = String(headers.EndDate || headers.UTCDate || headers.Date || '').trim();
  const match = rawDate.match(/^(\d{4})[.-](\d{2})[.-](\d{2})$/);
  if (!match) return { playedAt: fallback, dateLabel: 'Date unknown' };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return { playedAt: fallback, dateLabel: 'Date unknown' };
  const rawTime = String(headers.EndTime || headers.UTCTime || headers.StartTime || '').trim();
  const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  const hours = timeMatch ? Math.min(23, Number(timeMatch[1])) : 12;
  const minutes = timeMatch ? Math.min(59, Number(timeMatch[2])) : 0;
  const seconds = timeMatch && timeMatch[3] !== undefined ? Math.min(59, Number(timeMatch[3])) : 0;
  return {
    playedAt: Date.UTC(year, month - 1, day, hours, minutes, seconds),
    dateLabel: `${MONTHS[month - 1]} ${day}`
  };
}

function parseNumeric(value) {
  const rating = Number(String(value || '').replace(/[^0-9]/g, ''));
  return Number.isFinite(rating) && rating > 0 ? Math.round(rating) : null;
}

export function formatTimeControl(value) {
  const raw = String(value || '').trim();
  if (!raw || raw === '-' || raw === '?') return '—';
  const match = raw.match(/^(\d+)(?:\+(\d+))?$/);
  if (!match) return raw;
  let base = Number(match[1]);
  const increment = Number(match[2] || 0);
  // PGN TimeControl is in seconds, but exported files sometimes carry minutes.
  if (base > 0 && base <= 30 && increment <= 30) base *= 60;
  const minutes = base % 60 === 0 ? String(base / 60) : (base / 60).toFixed(1);
  const estimated = base + 40 * increment;
  const category = estimated < 180 ? 'Bullet' : estimated < 480 ? 'Blitz' : estimated < 1500 ? 'Rapid' : 'Classical';
  return `${category} ${minutes}+${increment}`;
}

function openingFromRecords(records) {
  const played = records.map((record) => String(record.san || '').replace(/[+#?!]+/g, '').trim());
  let best = null;
  for (const entry of Array.isArray(OPENING_BOOK) ? OPENING_BOOK : []) {
    const line = String(entry?.[1] || '').split(/\s+/).filter(Boolean);
    if (!line.length || line.length > played.length) continue;
    if (!line.every((move, index) => move === played[index])) continue;
    if (!best || line.length > best.length) best = { line, name: entry[0] };
  }
  return best?.name || '';
}

export function openingNameFromEcoUrl(ecoUrl) {
  const raw = String(ecoUrl || '').trim();
  if (!raw) return '';
  const slug = raw.replace(/^.*\/openings\//i, '').replace(/[?#].*$/, '');
  if (!slug || slug === raw) return '';
  // Strip trailing move notation like "-1.e4-c6", "...3.d3-dxe4", "-3...Bf5", or "-4.d4"
  const withoutMoves = slug
    .replace(/(?:\.{2,}|-)\d+(?:\.{1,3}|\s).*$/, '')
    .replace(/-\d+-[A-Za-z].*$/, '')
    .replace(/\.+$/, '');
  const words = withoutMoves
    .replace(/[-_]+/g, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words || words.length < 3) return '';
  return words;
}

export function openingNameFor(headers = {}, records = []) {
  return String(headers.Opening || '').trim()
    || String(headers.OpeningName || '').trim()
    || openingNameFromEcoUrl(headers.ECOUrl)
    || openingFromRecords(records)
    || (String(headers.ECO || '').trim() ? String(headers.ECO).trim() : '')
    || 'Unknown opening';
}

export function gameKey({ provider, externalId, sourceKey }) {
  const normalizedProvider = normalizeProvider(provider);
  const id = String(externalId || '').trim();
  if (normalizedProvider !== 'pgn' && id) return `${normalizedProvider}:${id}`;
  return `pgn:${sourceKey || ''}`;
}

/**
 * Build one list row from a PGN. Pure except for Date.now() when metadata does
 * not carry importedAt; parsing errors throw so import can report one bad game
 * without discarding the rest.
 */
export function gameFromPgn(pgn, metadata = {}) {
  const text = String(pgn || '').trim();
  if (!text) throw new Error('The game is empty.');
  let parsed;
  try {
    parsed = replayPgn(text);
  } catch (error) {
    throw new Error(error?.message ? `Could not read the moves (${error.message}).` : 'Could not read the moves.');
  }
  const records = Array.isArray(parsed.records) ? parsed.records : [];
  if (!records.length) throw new Error('No moves were found in this game.');
  const headers = parsed.headers || {};
  const importedAt = Number(metadata.importedAt) || Date.now();
  const sourceKey = pgnKeyFromParsed(headers, records, text);
  const provider = normalizeProvider(metadata.provider || metadata.importSource);
  const externalId = String(metadata.externalId || metadata.id || externalIdFrom(metadata.url) || '').trim();
  const account = metadata.account || null;
  const username = String(account?.username || metadata.username || '').trim();
  const white = String(headers.White || metadata.white || 'White').trim();
  const black = String(headers.Black || metadata.black || 'Black').trim();
  const accountMatchesWhite = Boolean(username) && username.toLowerCase() === white.toLowerCase();
  const accountMatchesBlack = Boolean(username) && username.toLowerCase() === black.toLowerCase();
  const userColor = accountMatchesBlack && !accountMatchesWhite ? 'b' : 'w';
  const result = normalizeResult(headers.Result !== '*' ? headers.Result : metadata.result);
  const { playedAt, dateLabel } = parsePlayedDate(headers, importedAt, metadata.endTime);
  const rawTimeControl = String(headers.TimeControl || metadata.timeControl || '').trim();
  const last = records[records.length - 1];
  const whiteRating = parseNumeric(headers.WhiteElo);
  const blackRating = parseNumeric(headers.BlackElo);
  const opponentColor = userColor === 'w' ? 'b' : 'w';
  const outcome = result === '*'
    ? 'unfinished'
    : result === '1/2-1/2' ? 'draw'
      : (result === '1-0') === (userColor === 'w') ? 'win' : 'loss';
  return {
    key: gameKey({ provider, externalId, sourceKey }),
    sourceKey,
    provider,
    providerName: providerLabel(provider),
    externalId,
    url: providerGameUrl(provider, externalId, metadata.url),
    accountId: String(account?.id || metadata.accountId || ''),
    accountLabel: String(metadata.accountLabel || accountDisplayName(account) || ''),
    accountTag: String(account?.tag || metadata.accountTag || ''),
    username,
    white,
    black,
    whiteRating,
    blackRating,
    youRating: userColor === 'w' ? whiteRating : blackRating,
    opponentRating: opponentColor === 'w' ? whiteRating : blackRating,
    opponent: opponentColor === 'w' ? white : black,
    userColor,
    result,
    outcome,
    termination: String(headers.Termination || '').trim(),
    playedAt,
    dateLabel,
    timeControl: rawTimeControl,
    timeControlLabel: formatTimeControl(rawTimeControl),
    opening: openingNameFor(headers, records),
    moveCount: records.length,
    moveNumber: Math.ceil(records.length / 2),
    finalFen: parsed.finalFen,
    lastMove: last?.uci ? { from: last.uci.slice(0, 2), to: last.uci.slice(2, 4), san: last.san } : null,
    pgn: text,
    importedAt
  };
}

export function parsePgnText(text, metadata = {}) {
  const chunks = splitPgnGames(text);
  const games = [];
  const errors = [];
  if (!chunks.length) return { games, errors: [{ index: 0, label: 'PGN', message: 'Paste or drop a PGN to add games.' }] };
  chunks.forEach((chunk, index) => {
    const label = [readHeader(chunk, 'White'), readHeader(chunk, 'Black')].filter(Boolean).join(' vs ') || `Game ${index + 1}`;
    try {
      games.push(gameFromPgn(chunk, { ...metadata, importedAt: metadata.importedAt ? metadata.importedAt + index : undefined }));
    } catch (error) {
      errors.push({ index, label, message: error.message || 'Could not parse this game.' });
    }
  });
  return { games, errors };
}

export function gameIdentityKeys(game) {
  return new Set([game?.key, game?.sourceKey ? `pgn:${game.sourceKey}` : '', game?.sourceKey].filter(Boolean));
}

function isNoonFallbackTimestamp(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return true;
  const dt = new Date(value);
  return dt.getUTCHours() === 12 && dt.getUTCMinutes() === 0 && dt.getUTCSeconds() === 0 && dt.getUTCMilliseconds() === 0;
}

export function mergeGames(...lists) {
  const unique = new Map();
  for (const game of lists.flat()) {
    if (!game || !game.pgn || !game.key) continue;
    const identity = game.sourceKey || game.key;
    const existing = unique.get(identity);
    if (!existing) {
      unique.set(identity, game);
      continue;
    }
    // Keep one copy, but let provider metadata replace an earlier plain-PGN
    // import of the same moves so the review can open on the original site,
    // and upgrade legacy noon-only timestamps or missing account fields.
    if (existing.provider === 'pgn' && game.provider !== 'pgn') {
      unique.set(identity, game);
      continue;
    }
    const betterPlayedAt = (isNoonFallbackTimestamp(existing.playedAt) && !isNoonFallbackTimestamp(game.playedAt))
      ? game.playedAt
      : existing.playedAt;
    const upgraded = {
      ...existing,
      playedAt: betterPlayedAt,
      dateLabel: existing.dateLabel && existing.dateLabel !== 'Date unknown' ? existing.dateLabel : game.dateLabel,
      accountId: existing.accountId || game.accountId,
      accountLabel: existing.accountLabel || game.accountLabel,
      accountTag: existing.accountTag || game.accountTag,
      url: existing.url || game.url,
      externalId: existing.externalId || game.externalId
    };
    unique.set(identity, upgraded);
  }
  return [...unique.values()].sort((left, right) => {
    const played = Number(right.playedAt || 0) - Number(left.playedAt || 0);
    if (played) return played;
    return Number(right.importedAt || 0) - Number(left.importedAt || 0);
  });
}

export function gameFromReview(item) {
  const review = item?.review;
  const pgn = review?.pgn || (review?.records?.length ? toAnnotatedPgn(review) : '');
  if (!pgn) return null;
  try {
    return gameFromPgn(pgn, {
      importSource: item.importSource,
      username: item.username,
      externalId: item.externalId,
      accountId: item.accountId,
      accountLabel: item.accountLabel,
      importedAt: Number(item.id) || undefined
    });
  } catch (_error) {
    return null;
  }
}

export function gamesFromLibrary(library) {
  return (Array.isArray(library) ? library : []).map(gameFromReview).filter(Boolean);
}

export function migrateGames(library, storedGames) {
  return mergeGames(Array.isArray(storedGames) ? storedGames : [], gamesFromLibrary(library));
}

export function readStoredGames() {
  try {
    const raw = JSON.parse(localStorage.getItem(GAMES_STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    const upgraded = raw
      .filter((game) => game && typeof game === 'object' && game.pgn && game.key)
      .map((game) => {
        const opening = String(game.opening || '').trim();
        if (!opening || /^[A-E]\d{2}$/.test(opening) || /\.{2,}/.test(opening)) {
          const ecoUrlMatch = String(game.pgn).match(/\[ECOUrl\s+"([^"]+)"\]/i);
          const derived = ecoUrlMatch ? openingNameFromEcoUrl(ecoUrlMatch[1]) : '';
          if (derived) return { ...game, opening: derived };
        }
        return game;
      });
    return mergeGames(upgraded);
  } catch (_error) {
    console.warn('[games] ignoring corrupted local game storage:', _error);
    return [];
  }
}

export function persistGames(games) {
  const list = Array.isArray(games) ? games : [];
  const caps = [GAMES_MAX_STORED, 500, 250, 100];
  let lastError = null;
  for (const cap of caps) {
    const slice = list.slice(0, cap);
    try {
      localStorage.setItem(GAMES_STORAGE_KEY, JSON.stringify(slice));
      return true;
    } catch (error) {
      lastError = error;
      if (slice.length < cap) break;
    }
  }
  console.warn('[games] could not save the local game list:', lastError);
  return false;
}

export function readGameSyncState() {
  try {
    const raw = JSON.parse(localStorage.getItem(GAMES_SYNC_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (_error) {
    return {};
  }
}

export function persistGameSyncState(state) {
  try { localStorage.setItem(GAMES_SYNC_KEY, JSON.stringify(state || {})); } catch (_error) { /* Session state still works. */ }
}

export function accountNameForGame(game, accounts = []) {
  const account = accounts.find((item) => item.id === game?.accountId)
    || accounts.find((item) => item.username && item.username.toLowerCase() === String(game?.username || '').toLowerCase());
  return game?.accountLabel || accountDisplayName(account) || providerLabel(game?.provider);
}

export function relativeSyncLabel(timestamp, now = Date.now()) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return 'not synced yet';
  const minutes = Math.max(0, Math.floor((now - value) / 60_000));
  if (minutes < 1) return 'synced just now';
  if (minutes < 60) return `synced ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `synced ${hours} hr ago`;
  return `synced ${Math.floor(hours / 24)} d ago`;
}

export function outcomePresentation(outcome) {
  if (outcome === 'win') return { label: 'Won', symbol: '+', className: 'win' };
  if (outcome === 'loss') return { label: 'Lost', symbol: '−', className: 'loss' };
  if (outcome === 'draw') return { label: 'Draw', symbol: '=', className: 'draw' };
  return { label: 'Open', symbol: '·', className: 'open' };
}

export function endingText(game) {
  if (!game) return '';
  const raw = String(game.termination || '').trim();
  const normalized = raw.toLowerCase();
  let ending = '';
  if (!normalized || normalized === 'normal') {
    ending = outcomePresentation(game.outcome).label.toLowerCase() === 'draw' ? 'Draw' : 'Game over';
  } else if (/abandoned/i.test(raw)) {
    ending = 'Abandoned';
  } else if (/checkmate/i.test(raw)) {
    ending = 'Checkmate';
  } else if (/resign/i.test(raw)) {
    ending = 'Resignation';
  } else if (/on time|time forfeit|timeout/i.test(raw)) {
    ending = 'Time forfeit';
  } else if (/stalemate/i.test(raw)) {
    ending = 'Draw by stalemate';
  } else if (/repetition/i.test(raw)) {
    ending = 'Draw by repetition';
  } else if (/insufficient/i.test(raw)) {
    ending = 'Draw by insufficient material';
  } else if (/agreement/i.test(raw)) {
    ending = 'Draw by agreement';
  } else {
    ending = raw.replace(/_/g, ' ');
  }
  return `${ending} on move ${game.moveNumber}`;
}
