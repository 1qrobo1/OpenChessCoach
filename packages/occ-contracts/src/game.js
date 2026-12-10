'use strict';

// Canonical game normalization. Every workstream reads games through this
// module so that ids, dedupe keys, date formats, and time-control buckets agree.
//
// A game id is a content digest over the starting position, the SAN movetext,
// the players, and the event/date headers. Re-importing the same PGN therefore
// yields the same id, while a genuinely different game cannot collide. Importers
// must not invent ids: they call computeGameId().

const { createHash } = require('node:crypto');
const { replayPgn } = require('@openchesscoach/core');
const { parseTimeControl } = require('./time-control');
const { GAME_RESULTS, ContractError } = require('./contract');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MAX_HEADERS = 64;
const MAX_HEADER_LENGTH = 512;

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function normalizeHeaders(headers) {
  const normalized = {};
  if (!headers || typeof headers !== 'object') return normalized;
  for (const [name, value] of Object.entries(headers).slice(0, MAX_HEADERS)) {
    if (typeof value !== 'string') continue;
    const text = value.trim();
    if (!text) continue;
    normalized[name] = text.length > MAX_HEADER_LENGTH ? text.slice(0, MAX_HEADER_LENGTH) : text;
  }
  return normalized;
}

// The identity of a game: only stable, human-meaningful fields. Engine output,
// clocks, comments, and import metadata are excluded so that re-exporting an
// annotated PGN does not create a duplicate.
function canonicalKey(headers, records) {
  const startFen = String(headers?.FEN || START_FEN).trim();
  const movetext = records.map((record) => String(record.san || '').trim()).join(' ');
  return [
    startFen,
    movetext,
    String(headers?.Event || '').trim(),
    String(headers?.White || '').trim(),
    String(headers?.Black || '').trim(),
    String(headers?.Date || '').trim()
  ].join('\n');
}

function computeGameId(headers, records) {
  const movetext = records.map((record) => String(record.san || '').trim()).join(' ');
  // 32 hex chars (128 bits) is ample for a local library and keeps URLs short.
  return sha256(canonicalKey(headers, records)).slice(0, 32);
}

function normalizeDate(value) {
  const text = String(value || '').trim();
  if (!text || text.includes('?')) return null;
  const pgn = text.match(/^(\d{4})\.(\d{2})\.(\d{2})$/);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const match = pgn || iso;
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1500 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Reject impossible calendar days rather than silently rolling them over.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function playedAtFromHeaders(headers) {
  return normalizeDate(headers?.UTCDate) || normalizeDate(headers?.Date);
}

// Only an http(s) Site header is exported as a source URL. Local paths and
// file:// URLs in imported PGNs stay out of API payloads.
function sourceUrlFromHeaders(headers) {
  const site = String(headers?.Site || '').trim();
  return /^https?:\/\//i.test(site) ? site.slice(0, 500) : null;
}

// Case-insensitive exact-name match against the two player headers. Returns
// null when the name is absent or ambiguous; never guesses a side.
function identifyPlayer(headers, playerName) {
  const target = String(playerName || '').trim().toLowerCase();
  if (!target) return null;
  const white = String(headers?.White || '').trim().toLowerCase();
  const black = String(headers?.Black || '').trim().toLowerCase();
  if (white === target && black === target) return null;
  if (white === target) return 'w';
  if (black === target) return 'b';
  return null;
}

function normalizePgn(pgn) {
  return String(pgn || '').replace(/\r\n?/g, '\n').trim();
}

/**
 * Parse one PGN into the shared GameSummary shape.
 *
 * Throws ContractError on empty or unplayable input; callers that import many
 * games should catch per game and record the rejection.
 */
function summarizeGame({ pgn, provenance = null, source = null, player = null } = {}) {
  const text = normalizePgn(pgn);
  if (!text) throw new ContractError('game', ['pgn is required']);

  let replay;
  try {
    replay = replayPgn(text);
  } catch (error) {
    throw new ContractError('game', [`PGN could not be replayed: ${error.message || 'parse error'}`]);
  }
  if (!Array.isArray(replay.records) || replay.records.length === 0) {
    throw new ContractError('game', ['the PGN contains no playable moves']);
  }

  const headers = normalizeHeaders(replay.headers);
  const resultHeader = String(headers.Result || '*').trim();
  const result = GAME_RESULTS.includes(resultHeader) ? resultHeader : '*';
  const moves = replay.records.map((record) => record.san);

  return {
    id: computeGameId(headers, replay.records),
    headers,
    moves,
    plyCount: moves.length,
    startFen: headers.FEN || START_FEN,
    finalFen: replay.finalFen,
    result,
    playedAt: playedAtFromHeaders(headers),
    timeControl: parseTimeControl(headers.TimeControl),
    playerColor: identifyPlayer(headers, player),
    source: {
      provider: source?.provider ? String(source.provider).slice(0, 40) : null,
      url: source?.url ? String(source.url).slice(0, 500) : sourceUrlFromHeaders(headers)
    },
    pgn: text,
    digest: sha256(text),
    ...(provenance ? { provenance } : {})
  };
}

// Listing payload: game bodies are omitted unless the caller asks for them, so
// a library listing never ships megabytes of PGN.
function toPublicGame(game, { includePgn = false } = {}) {
  const { pgn, ...rest } = game;
  return includePgn ? { ...rest, pgn } : { ...rest };
}

module.exports = {
  MAX_HEADER_LENGTH,
  MAX_HEADERS,
  START_FEN,
  canonicalKey,
  computeGameId,
  identifyPlayer,
  normalizeDate,
  normalizeHeaders,
  normalizePgn,
  playedAtFromHeaders,
  sha256,
  sourceUrlFromHeaders,
  summarizeGame,
  toPublicGame
};
