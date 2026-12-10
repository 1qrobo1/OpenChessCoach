// Ratings are per account and per time control. There is no cross-account or
// cross-provider merge: the primary account supplies the top-bar number, and
// every graph/history query selects exactly one account.
//
// Provider contracts verified 2026-11-13:
// - Chess.com Published-Data API: /pub/player/{u}/stats,
//   /pub/player/{u}/games/archives and /pub/player/{u}/games/{YYYY}/{MM}.
//   Serial access is unlimited, parallel requests may 429, and endpoints
//   refresh at most every 12 hours. Monthly game player.rating is the rating
//   after the game finished.
// - Lichess: /api/user/{u} and /api/user/{u}/rating-history. One request at a
//   time; after a 429 wait a full minute. rating-history points are
//   [year, zero-based month, day, rating].
// Both endpoints returned Access-Control-Allow-Origin: * to a browser-origin
// request, so the app does not proxy these public reads.

export const RATING_SETTINGS_KEY = 'openchesscoach.ratingSettings';
export const RATING_CACHE_KEY = 'openchesscoach.ratingCache';

export const RATING_SYNC_TIMEOUT_MS = 120_000;
export const RATING_STALE_MS = 24 * 60 * 60_000;
export const LICHESS_REFRESH_MS = 15 * 60_000;
export const CHESSCOM_REFRESH_MS = 12 * 60 * 60_000;
export const CHESSCOM_HISTORY_MONTHS = 24;
export const CHESSCOM_OLDER_HISTORY_MONTHS = 24;
export const RATING_ESTIMATE_MIN_POINTS = 20;
export const TRAINING_START_RATING = 1500;
export const DEFAULT_TIME_CONTROL = 'rapid';

export const RATING_HISTORY_RANGES = [
  { id: '24', label: 'Last 24 months', months: 24 },
  { id: 'all', label: 'All cached', months: null }
];

export const RATING_PROVIDERS = [
  {
    id: 'chesscom',
    label: 'Chess.com',
    profile: (username) => `https://www.chess.com/member/${encodeURIComponent(username)}`,
    stats: (username) => `https://api.chess.com/pub/player/${encodeURIComponent(username)}/stats`,
    archives: (username) => `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`,
    month: (username, year, month) => `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${year}/${String(month).padStart(2, '0')}`
  },
  {
    id: 'lichess',
    label: 'Lichess',
    profile: (username) => `https://lichess.org/@/${encodeURIComponent(username)}`,
    user: (username) => `https://lichess.org/api/user/${encodeURIComponent(username)}`,
    ratingHistory: (username) => `https://lichess.org/api/user/${encodeURIComponent(username)}/rating-history`
  }
];

export const RATING_ACCOUNT_TAGS = [
  { id: 'primary', label: 'Primary' },
  { id: 'alt', label: 'Alt' },
  { id: 'other', label: 'Other' }
];

export const RATING_TIME_CONTROLS = ['bullet', 'blitz', 'rapid', 'classical', 'daily'];
export const RATING_TIME_CONTROL_LABELS = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  daily: 'Daily'
};

export function providerById(id) {
  return RATING_PROVIDERS.find((provider) => provider.id === id) || null;
}

// Public usernames only. Reject paths, URLs, spaces and token-shaped values.
export function normalizeUsername(value) {
  const username = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(username)) return '';
  return username;
}

export function usernameError(value) {
  const username = String(value || '').trim();
  if (!username) return 'Enter a username.';
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(username)) return 'Use 2–30 letters, numbers, underscores or hyphens.';
  return '';
}

export function labelError(value) {
  const label = String(value || '').trim();
  if (!label) return 'Add a label so accounts stay distinguishable.';
  if (label.length > 32) return 'Keep the label to 32 characters.';
  return '';
}

export function accountId(provider, username) {
  return `${provider}:${String(username || '').trim().toLowerCase()}`;
}

export function normalizeAccountTag(value) {
  const tag = String(value || '').trim().toLowerCase();
  return RATING_ACCOUNT_TAGS.some((item) => item.id === tag) ? tag : '';
}

export function accountTagLabel(value) {
  return RATING_ACCOUNT_TAGS.find((item) => item.id === value)?.label || '';
}

export function makeAccount({ provider, username, label = '', tag = '', includeInStats = true } = {}) {
  const providerInfo = providerById(provider);
  const cleanUsername = normalizeUsername(username);
  if (!providerInfo || !cleanUsername) return null;
  const cleanLabel = String(label || '').trim().slice(0, 32) || cleanUsername;
  return {
    id: accountId(provider, cleanUsername),
    provider: providerInfo.id,
    username: cleanUsername,
    label: cleanLabel,
    tag: normalizeAccountTag(tag),
    includeInStats: includeInStats !== false
  };
}

export function normalizeAccount(raw) {
  return makeAccount({
    provider: raw?.provider,
    username: raw?.username,
    label: raw?.label,
    tag: raw?.tag,
    includeInStats: raw?.includeInStats !== false
  });
}

export function normalizeAccounts(value) {
  const accounts = [];
  const seen = new Set();
  for (const raw of Array.isArray(value) ? value : []) {
    const account = normalizeAccount(raw);
    if (!account || seen.has(account.id)) continue;
    seen.add(account.id);
    accounts.push(account);
  }
  return accounts;
}

export function orderedAccounts(settings = {}) {
  const accounts = normalizeAccounts(settings.accounts);
  const primary = accounts.find((account) => account.id === settings.primaryId) || accounts[0] || null;
  if (!primary) return { primary: null, accounts };
  return {
    primary,
    accounts: [primary, ...accounts.filter((account) => account.id !== primary.id)]
  };
}

export function primaryAccount(settings = {}) {
  return orderedAccounts(settings).primary;
}

export function normalizeSettings(raw) {
  const base = raw && typeof raw === 'object' ? raw : {};
  const accounts = normalizeAccounts(base.accounts);
  const primaryId = accounts.some((account) => account.id === base.primaryId)
    ? base.primaryId
    : accounts[0]?.id || '';
  const statsScope = base.statsScope === 'all'
    || accounts.some((account) => account.id === base.statsScope && account.includeInStats !== false)
    ? (base.statsScope || 'all')
    : 'all';
  return {
    accounts,
    primaryId,
    timeControl: RATING_TIME_CONTROLS.includes(base.timeControl) ? base.timeControl : DEFAULT_TIME_CONTROL,
    statsScope
  };
}

export function accountById(settings, id) {
  return normalizeAccounts(settings?.accounts).find((account) => account.id === id) || null;
}

export function timeControlLabel(id) {
  return RATING_TIME_CONTROL_LABELS[id] || id || 'rating';
}

export function providerRefreshMs(provider) {
  return provider === 'chesscom' ? CHESSCOM_REFRESH_MS : LICHESS_REFRESH_MS;
}

export function trainingRating(progress = {}) {
  const rating = Number(progress?.rating);
  return Math.max(100, Number.isFinite(rating) ? Math.round(rating) : TRAINING_START_RATING);
}

export function trainingRatingTooltip(progress = {}) {
  const attempts = Math.max(0, Number(progress?.attempts) || 0);
  const source = 'It is not an account rating. Connect a Lichess or Chess.com username in Settings → Accounts for a real rating.';
  if (!attempts) return `Your estimated training rating starts at ${TRAINING_START_RATING}. ${source}`;
  return `Estimated training rating: starts at ${TRAINING_START_RATING} and rises 12 points for each new puzzle solved (${attempts} attempt${attempts === 1 ? '' : 's'} so far). ${source}`;
}

// ---------------------------------------------------------------- provider data

export function parseChesscomStats(data, requestedUsername = '') {
  if (!data || typeof data !== 'object') throw new Error('Chess.com returned an unexpected stats response.');
  const username = String(requestedUsername || '').trim();
  const ratings = {};
  const stats = {};
  for (const control of RATING_TIME_CONTROLS) {
    const item = data[`chess_${control}`];
    const rating = Number(item?.last?.rating);
    if (!Number.isFinite(rating)) continue;
    ratings[control] = Math.round(rating);
    const record = item.record || {};
    stats[control] = {
      current: Math.round(rating),
      lastDate: Number(item.last?.date) ? Number(item.last.date) * 1000 : null,
      best: Number.isFinite(Number(item.best?.rating)) ? Math.round(Number(item.best.rating)) : null,
      bestDate: Number(item.best?.date) ? Number(item.best.date) * 1000 : null,
      wins: Number(record.win) || 0,
      draws: Number(record.draw) || 0,
      losses: Number(record.loss) || 0
    };
  }
  if (!Object.keys(ratings).length) throw new Error(`${username} has no played Chess.com rating yet.`);
  return {
    provider: 'chesscom',
    username,
    ratings,
    stats,
    profileUrl: RATING_PROVIDERS[0].profile(username)
  };
}

export function parseLichessProfile(data, requestedUsername = '') {
  if (!data || typeof data !== 'object' || !data.perfs) throw new Error('Lichess returned an unexpected profile.');
  const username = String(data.username || data.id || requestedUsername || '').trim();
  if (!username) throw new Error('Lichess did not return a username.');
  const ratings = {};
  const stats = {};
  for (const control of RATING_TIME_CONTROLS) {
    // Chess.com calls this control daily; Lichess calls it correspondence.
    const perf = data.perfs[control === 'daily' ? 'correspondence' : control];
    const rating = Number(perf?.rating);
    const games = Number(perf?.games) || 0;
    if (!Number.isFinite(rating) || games <= 0) continue;
    ratings[control] = Math.round(rating);
    stats[control] = { current: Math.round(rating), games };
  }
  if (!Object.keys(ratings).length) throw new Error(`${username} has no played Lichess rating yet.`);
  return {
    provider: 'lichess',
    username,
    ratings,
    stats,
    profileUrl: RATING_PROVIDERS[1].profile(username)
  };
}

export function parseProviderProfile(provider, data, username) {
  if (provider === 'chesscom') return parseChesscomStats(data, username);
  if (provider === 'lichess') return parseLichessProfile(data, username);
  throw new Error('Unknown rating provider.');
}

const DRAW_RESULTS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export function resultFromChesscom(value) {
  if (value === 'win') return 'win';
  if (DRAW_RESULTS.has(value)) return 'draw';
  return 'loss';
}

// One chess.com month. `white.rating` / `black.rating` are documented as the
// rating after the game finished, so the point is recorded after that game.
export function parseChesscomMonth(data, username) {
  const wanted = String(username || '').trim().toLowerCase();
  const points = [];
  for (const game of Array.isArray(data?.games) ? data.games : []) {
    if (game?.rated === false) continue;
    if (game?.rules && game.rules !== 'chess') continue;
    const white = String(game?.white?.username || '').toLowerCase();
    const black = String(game?.black?.username || '').toLowerCase();
    const side = white === wanted ? game.white : black === wanted ? game.black : null;
    if (!side) continue;
    if (!RATING_TIME_CONTROLS.includes(game?.time_class)) continue;
    const rating = Number(side.rating);
    const date = Number(game.end_time) * 1000;
    if (!Number.isFinite(rating) || !Number.isFinite(date)) continue;
    const opponent = side === game.white ? game.black : game.white;
    const gameId = String(game.uuid || game.url || `${date}-${rating}`);
    points.push({
      date,
      rating: Math.round(rating),
      timeControl: game.time_class,
      result: resultFromChesscom(side.result),
      opponentRating: Number.isFinite(Number(opponent?.rating)) ? Math.round(Number(opponent.rating)) : null,
      opponent: String(opponent?.username || ''),
      gameId,
      url: String(game.url || ''),
      title: opponent?.username ? `vs ${opponent.username}` : 'Chess.com game'
    });
  }
  return points;
}

// Lichess normally returns an array of { name, points: [[year, month, day, rating], ...] }.
// Keep normal diagnostics shape-only: never persist or log a username or a full archive.
export function summarizeLichessHistory(data) {
  const rows = Array.isArray(data) ? data : [];
  return {
    responseType: Array.isArray(data) ? 'array' : data === null ? 'null' : typeof data,
    series: rows.map((series) => ({
      name: String(series?.name || ''),
      points: Array.isArray(series?.points) ? series.points.length : 0,
      pointShape: Array.isArray(series?.points?.[0]) ? 'array' : typeof series?.points?.[0]
    }))
  };
}

// Development-only diagnostics. Production builds pass dev=false and make no
// console calls. The raw response is redacted for the account username before
// it reaches the logger.
export function logLichessHistoryDiagnostics(historyData, parsed, profile, { dev = false, logger = console, redact = [] } = {}) {
  if (!dev || !logger) return null;
  const scrub = (value) => {
    try {
      let text = JSON.stringify(value);
      for (const secret of redact.filter(Boolean)) text = text.split(String(secret)).join('[redacted]');
      text = text.replace(/"(token|access_token|authorization)"\s*:\s*"[^"]*"/gi, '"$1":"[redacted]"');
      return JSON.parse(text);
    } catch (_error) { return '[unavailable]'; }
  };
  const shape = scrub(summarizeLichessHistory(historyData));
  logger.info?.('[rating-sync] Lichess rating-history shape', shape);
  const noHistory = Object.values(parsed?.history || {}).every((points) => !points?.length);
  if (noHistory) logger.warn?.('[rating-sync] Lichess rating-history raw response (empty parse)', scrub(historyData));
  const missing = Object.keys(profile?.ratings || {}).filter((control) => !parsed?.history?.[control]?.length);
  if (missing.length) logger.warn?.('[rating-sync] Lichess profile ratings without history points', scrub({ controls: missing, shape }));
  return shape;
}

export function parseLichessRatingHistory(data) {
  const history = Object.fromEntries(RATING_TIME_CONTROLS.map((control) => [control, []]));
  const ratings = {};
  for (const series of Array.isArray(data) ? data : []) {
    const rawControl = String(series?.name || '').toLowerCase();
    const control = rawControl === 'correspondence' ? 'daily' : rawControl;
    if (!RATING_TIME_CONTROLS.includes(control)) continue;
    for (const point of Array.isArray(series.points) ? series.points : []) {
      // Be tolerant of a proxy returning labelled points instead of tuples.
      const values = Array.isArray(point)
        ? point
        : point && typeof point === 'object'
          ? [point.year, point.month, point.day, point.rating]
          : null;
      if (!values || values.length < 4) continue;
      const [year, month, day, rating] = values.map(Number);
      if (![year, month, day, rating].every(Number.isFinite)) continue;
      const date = Date.UTC(year, month, day);
      if (!Number.isFinite(date)) continue;
      history[control].push({
        date,
        rating: Math.round(rating),
        timeControl: control,
        gameId: `lichess-${control}-${date}-${Math.round(rating)}`,
        title: 'Lichess rating history'
      });
    }
    history[control].sort((a, b) => a.date - b.date);
    if (history[control].length) ratings[control] = history[control][history[control].length - 1].rating;
  }
  // Some accounts have current perfs but no public rating-history points
  // (for example when history is hidden). Keep the profile rating and leave
  // the graph empty rather than failing the whole account.
  return { history, ratings };
}

export function lichessHistoryNotice(entry, timeControl = DEFAULT_TIME_CONTROL) {
  if (entry?.provider !== 'lichess') return '';
  if (historyFor(entry, timeControl).length) return '';
  return ratingFor(entry, timeControl) === null
    ? ''
    : 'Lichess returned no rating history for this account';
}

export function emptyHistory() {
  return Object.fromEntries(RATING_TIME_CONTROLS.map((control) => [control, []]));
}

export function mergeHistory(existing = {}, incoming = []) {
  const next = emptyHistory();
  for (const control of RATING_TIME_CONTROLS) {
    const map = new Map();
    for (const point of [...(existing?.[control] || []), ...incoming.filter((entry) => entry.timeControl === control)]) {
      if (!point || !Number.isFinite(Number(point.date)) || !Number.isFinite(Number(point.rating))) continue;
      map.set(point.gameId || `${point.date}-${point.rating}`, {
        ...point,
        date: Number(point.date),
        rating: Math.round(Number(point.rating))
      });
    }
    next[control] = [...map.values()].sort((a, b) => a.date - b.date);
  }
  return next;
}

export function historyFor(entry, timeControl) {
  return Array.isArray(entry?.history?.[timeControl]) ? entry.history[timeControl] : [];
}

export function ratingFor(entry, timeControl) {
  const direct = Number(entry?.ratings?.[timeControl]);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
  const points = historyFor(entry, timeControl);
  return points.length ? points[points.length - 1].rating : null;
}

export function historyStats(points = []) {
  if (!points.length) {
    return { points: 0, current: null, first: null, peak: null, low: null, change: null, wins: 0, draws: 0, losses: 0, hasResults: false, score: null, lastDate: null };
  }
  const ratings = points.map((point) => Number(point.rating));
  const wins = points.filter((point) => point.result === 'win').length;
  const draws = points.filter((point) => point.result === 'draw').length;
  const losses = points.filter((point) => point.result === 'loss').length;
  const hasResults = points.some((point) => point.result);
  const resultGames = wins + draws + losses;
  return {
    points: points.length,
    current: ratings[ratings.length - 1],
    first: ratings[0],
    peak: Math.max(...ratings),
    low: Math.min(...ratings),
    change: ratings[ratings.length - 1] - ratings[0],
    wins,
    draws,
    losses,
    hasResults,
    score: hasResults && resultGames ? Math.round((wins + draws * 0.5) / resultGames * 100) : null,
    lastDate: points[points.length - 1].date
  };
}

export function parseArchiveMonth(url) {
  const match = String(url || '').match(/\/games\/(\d{4})\/(\d{1,2})\/?$/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), key: `${match[1]}-${String(Number(match[2])).padStart(2, '0')}` };
}

export function allArchiveMonths(urls = []) {
  return (Array.isArray(urls) ? urls : [])
    .map((url) => ({ url, ...parseArchiveMonth(url) }))
    .filter((entry) => entry.year && entry.month)
    .sort((a, b) => b.year - a.year || b.month - a.month);
}

export function recentArchiveMonths(urls = [], limit = CHESSCOM_HISTORY_MONTHS) {
  return allArchiveMonths(urls).slice(0, Math.max(1, limit));
}

// The next serial chunk, newest first. Skipped months are cached and are never
// requested again; a 429 in the middle leaves the already fetched months cached.
export function planOlderArchiveMonths(urls = [], fetchedMonths = {}, limit = CHESSCOM_OLDER_HISTORY_MONTHS) {
  return allArchiveMonths(urls)
    .filter((entry) => !fetchedMonths?.[entry.key])
    .slice(0, Math.max(1, limit));
}

export function archiveCoverage(entry) {
  const all = allArchiveMonths(entry?.archiveUrls);
  if (!all.length) return { known: false, total: 0, cached: 0, remaining: null, hasOlder: false };
  const cached = all.filter((month) => entry?.months?.[month.key]).length;
  return { known: true, total: all.length, cached, remaining: all.length - cached, hasOlder: cached < all.length };
}

export function filterHistoryRange(points = [], range = 'all', now = Date.now()) {
  if (range !== '24') return Array.isArray(points) ? points : [];
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 24);
  return (Array.isArray(points) ? points : []).filter((point) => Number(point?.date) >= cutoff.getTime());
}

export function removeAccountState(settings = {}, cache = {}, statuses = {}, id = '') {
  const accounts = normalizeAccounts(settings.accounts).filter((account) => account.id !== id);
  const nextCache = { ...cache };
  const nextStatuses = { ...statuses };
  delete nextCache[id];
  delete nextStatuses[id];
  return {
    settings: {
      ...settings,
      accounts,
      primaryId: settings.primaryId === id ? accounts[0]?.id || '' : settings.primaryId,
      statsScope: settings.statsScope === id ? 'all' : settings.statsScope
    },
    cache: nextCache,
    statuses: nextStatuses
  };
}

// ------------------------------------------------------------------ copy/view

export function ageLabel(timestamp, now = Date.now()) {
  if (!Number.isFinite(Number(timestamp)) || !Number(timestamp)) return 'never';
  const age = Math.max(0, Number(now) - Number(timestamp));
  if (age < 60_000) return 'just now';
  const minutes = Math.floor(age / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function syncBackoffMs(failures = 1, { rateLimited = false } = {}) {
  if (rateLimited) return 60_000;
  return Math.min(60 * 60_000, 60_000 * (2 ** Math.max(0, Number(failures) - 1)));
}

export function ratingErrorMessage(provider, status, username = '', fallback = '') {
  const label = providerById(provider)?.label || 'The provider';
  if (status === 404) return `No ${label} account named ${username}.`;
  if (status === 403) return `${label} refused this browser request. Try again later.`;
  if (status === 429) return `${label} is rate-limiting requests. Waiting before retrying.`;
  if (status >= 500) return `${label} is unavailable right now.`;
  return fallback || `Could not reach ${label}.`;
}

export function accountConnectionCopy(account, { entry = null, status = {}, online = true, now = Date.now(), timeControl = DEFAULT_TIME_CONTROL } = {}) {
  const provider = providerById(account?.provider);
  const label = account?.label || provider?.label || 'Account';
  if (!account) return { state: 'not-connected', label: 'Not connected', detail: 'Add a public username to read a rating.' };
  if (status.state === 'syncing') {
    const detail = account.provider === 'chesscom'
      ? `Reading public ratings and up to 24 monthly game archives for ${account.username}. Games are not saved.`
      : `Reading public ratings and rating history for ${account.username}.`;
    return { state: 'syncing', label: 'Syncing…', detail };
  }
  if (!online) {
    return {
      state: 'stale',
      label: entry ? 'Offline · cached' : 'Offline',
      detail: entry ? `Showing cached data, last synced ${ageLabel(entry.lastSynced, now)}.` : `No cached ${provider?.label || 'provider'} data yet.`
    };
  }
  if (status.state === 'error') {
    return {
      state: 'stale',
      label: entry ? 'Stale · cached' : 'Sync failed',
      detail: entry ? `${status.error || 'Sync failed'} Last synced ${ageLabel(entry.lastSynced, now)}.` : status.error || 'Sync failed.'
    };
  }
  if (entry) {
    const rating = ratingFor(entry, timeControl);
    const stale = now - Number(entry.lastSynced) > RATING_STALE_MS;
    return {
      state: stale ? 'stale' : 'connected',
      label: stale ? 'Stale · cached' : 'Connected',
      detail: rating !== null
        ? `${rating} ${timeControl} · synced ${ageLabel(entry.lastSynced, now)}.`
        : `No ${timeControl} rating on ${provider?.label || 'the provider'} · synced ${ageLabel(entry.lastSynced, now)}.`
    };
  }
  return { state: 'syncing', label: 'Waiting for sync', detail: `Reading the public ${provider?.label || 'provider'} profile and rating history.` };
}

export function deriveAccountRows(settings = {}, cache = {}, statuses = {}, { online = true, now = Date.now(), timeControl = DEFAULT_TIME_CONTROL } = {}) {
  const ordered = orderedAccounts(settings);
  return ordered.accounts.map((account) => {
    const provider = providerById(account.provider);
    const entry = cache?.[account.id] || null;
    const status = statuses?.[account.id] || {};
    const copy = accountConnectionCopy(account, { entry, status, online, now, timeControl });
    return {
      ...account,
      providerLabel: provider?.label || account.provider,
      primary: account.id === ordered.primary?.id,
      entry,
      status,
      ...copy,
      statusLabel: copy.label,
      label: account.label,
      rating: ratingFor(entry, timeControl),
      lastSynced: entry?.lastSynced ? ageLabel(entry.lastSynced, now) : 'never',
      profileUrl: entry?.profileUrl || provider?.profile?.(account.username) || ''
    };
  });
}

// The top-bar pill always follows the primary account + selected time control.
// If that exact pair has no provider rating, it says so; it never falls back to
// another time control, another account, or the training estimate.
export function deriveRatingView({
  settings = {}, cache = {}, statuses = {}, progress = {}, now = Date.now(), online = true
} = {}) {
  const ordered = orderedAccounts(settings);
  const account = ordered.primary;
  if (!account) {
    const rating = trainingRating(progress);
    const attempts = Math.max(0, Number(progress?.attempts) || 0);
    if (attempts > 0) {
      return {
        state: 'estimated', provider: null, providerLabel: null, accountLabel: null, username: null,
        rating, timeControl: null, label: `Estimated ${rating}`, title: trainingRatingTooltip(progress)
      };
    }
    return {
      state: 'not-connected', provider: null, providerLabel: null, accountLabel: null, username: null,
      rating: null, timeControl: null, label: 'Connect account', title: trainingRatingTooltip(progress)
    };
  }

  const provider = providerById(account.provider);
  const timeControl = RATING_TIME_CONTROLS.includes(settings.timeControl) ? settings.timeControl : DEFAULT_TIME_CONTROL;
  const entry = cache?.[account.id] || null;
  const status = statuses?.[account.id] || {};
  const rating = ratingFor(entry, timeControl);
  const syncing = status.state === 'syncing';
  const failed = !online || status.state === 'error';
  const stale = failed || Boolean(entry && now - Number(entry.lastSynced) > RATING_STALE_MS);
  const control = timeControlLabel(timeControl);
  const base = {
    provider: account.provider,
    providerLabel: provider?.label || account.provider,
    accountLabel: account.label,
    username: account.username,
    timeControl,
    accountId: account.id
  };

  if (syncing) {
    return {
      ...base, state: 'syncing', rating,
      label: rating !== null ? `${account.label} ${rating} · ${control} · syncing` : `Syncing ${account.label}…`,
      title: rating !== null
        ? `Refreshing ${provider?.label} ${control} for ${account.label} (@${account.username}). Showing the cached rating until the request finishes.`
        : `Reading the public ${provider?.label} profile for ${account.label} (@${account.username}). No token or password is used.`
    };
  }

  if (rating !== null) {
    return {
      ...base,
      state: stale ? 'stale' : 'connected',
      rating,
      label: `${account.label} ${rating} · ${control}${stale ? ' · stale' : ''}`,
      title: stale
        ? `Cached ${provider?.label} ${control} rating for ${account.label} (@${account.username}), last synced ${ageLabel(entry.lastSynced, now)}. ${failed ? (status.error || 'You appear to be offline.') : 'Refresh to check for a newer rating.'}`
        : `${provider?.label} ${control} rating for ${account.label} (@${account.username}). Last synced ${ageLabel(entry.lastSynced, now)}.`
    };
  }

  if (failed) {
    return {
      ...base, state: 'stale', rating: null,
      label: `${account.label} · retry`,
      title: `${status.error || `Could not reach ${provider?.label}.`} Open Settings → Accounts to retry.`
    };
  }

  if (entry) {
    return {
      ...base, state: 'connected', rating: null,
      label: `${account.label} · no ${control}`,
      title: `${account.label} (@${account.username}) has no ${control} rating on ${provider?.label}. Choose another time control in Settings → Accounts.`
    };
  }

  return {
    ...base, state: 'syncing', rating: null,
    label: `Syncing ${account.label}…`,
    title: `Reading the public ${provider?.label} profile for ${account.label} (@${account.username}).`
  };
}
