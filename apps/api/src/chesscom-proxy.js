const USERNAME_RE = /^[A-Za-z0-9_-]{2,40}$/;

function validateChesscomUsername(raw) {
  const username = String(raw || '').trim();
  if (!USERNAME_RE.test(username)) return null;
  return username.toLowerCase();
}

function validateArchiveYearMonth(rawYear, rawMonth, now = new Date()) {
  const year = Number(rawYear);
  const month = Number(rawMonth);
  const maxYear = now.getUTCFullYear() + 1;
  if (!Number.isInteger(year) || year < 2007 || year > maxYear) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month, monthPad: String(month).padStart(2, '0') };
}

function buildChesscomUpstreamUrl(kind, username, yearMonth = null) {
  const cleanUser = validateChesscomUsername(username);
  if (!cleanUser) return null;
  const encoded = encodeURIComponent(cleanUser);
  if (kind === 'stats') {
    return `https://api.chess.com/pub/player/${encoded}/stats`;
  }
  if (kind === 'archives') {
    return `https://api.chess.com/pub/player/${encoded}/games/archives`;
  }
  if (kind === 'month') {
    const ym = yearMonth && typeof yearMonth === 'object'
      ? validateArchiveYearMonth(yearMonth.year, yearMonth.month)
      : null;
    if (!ym) return null;
    return `https://api.chess.com/pub/player/${encoded}/games/${ym.year}/${ym.monthPad}`;
  }
  return null;
}

function slimChesscomSide(side) {
  if (!side || typeof side !== 'object') return null;
  return {
    username: side.username,
    rating: side.rating,
    result: side.result
  };
}

// Rating history only needs per-game metadata, never full PGN strings or clocks.
// Stripping PGNs cuts active-account archive payloads by ~92% (e.g. 2.4 MB -> 150 KB).
function slimChesscomMonthlyArchive(payload) {
  if (!payload || typeof payload !== 'object') return { games: [] };
  const rawGames = Array.isArray(payload.games) ? payload.games : [];
  const games = [];
  for (let i = 0; i < rawGames.length; i += 1) {
    const game = rawGames[i];
    if (!game || typeof game !== 'object') continue;
    if (game.rated === false) continue;
    if (game.rules && game.rules !== 'chess') continue;
    games.push({
      uuid: game.uuid,
      url: game.url,
      rated: game.rated !== false,
      rules: game.rules || 'chess',
      time_class: game.time_class,
      end_time: game.end_time,
      white: slimChesscomSide(game.white),
      black: slimChesscomSide(game.black)
    });
  }
  return { games };
}

module.exports = {
  validateChesscomUsername,
  validateArchiveYearMonth,
  buildChesscomUpstreamUrl,
  slimChesscomMonthlyArchive
};

