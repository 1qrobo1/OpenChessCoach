import { RATING_ESTIMATE_MIN_POINTS } from './rating.js';

const CRITICAL = new Set(['blunder', 'mistake', 'miss']);
const DAY = 86400000;

export const PLAYER_PROVIDERS = [
  { id: 'lichess', label: 'Lichess' },
  { id: 'chesscom', label: 'Chess.com' }
];

export const PLAYER_TIME_CONTROLS = [
  { id: 'bullet', label: 'Bullet' },
  { id: 'blitz', label: 'Blitz' },
  { id: 'rapid', label: 'Rapid' },
  { id: 'classical', label: 'Classical' },
  { id: 'unknown', label: 'Unknown' }
];

export const PLAYER_RANGES = [
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: '365', label: 'Last year', days: 365 },
  { id: 'all', label: 'All games', days: null }
];

const finite = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

function providerFor(item) {
  return item.importSource === 'chesscom' ? 'chesscom' : item.importSource === 'lichess' ? 'lichess' : null;
}

function usernameFor(item) {
  return String(item.username || '').trim();
}

export function playerColorFor(item) {
  const username = usernameFor(item).toLowerCase();
  if (!username) return null;
  const headers = item.review?.headers || {};
  if (String(headers.White || '').toLowerCase() === username) return 'w';
  if (String(headers.Black || '').toLowerCase() === username) return 'b';
  return null;
}

export function gameDateFor(headers = {}) {
  const match = /^(\d{4})[.\-/](\d{2})[.\-/](\d{2})/.exec(String(headers.UTCDate || headers.Date || ''));
  if (!match) return null;
  const date = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(date) ? date : null;
}

export function timeClassFor(timeControl) {
  const base = parseInt(String(timeControl || '').split('+')[0], 10);
  if (!Number.isFinite(base) || base <= 0) return 'unknown';
  if (base < 180) return 'bullet';
  if (base < 600) return 'blitz';
  if (base < 1800) return 'rapid';
  return 'classical';
}

export function resultFor(headers = {}, color) {
  if (headers.Result === '1-0') return color === 'w' ? 'win' : 'loss';
  if (headers.Result === '0-1') return color === 'b' ? 'win' : 'loss';
  if (headers.Result === '1/2-1/2') return 'draw';
  return null;
}

function openingFor(item) {
  const headers = item.review?.headers || {};
  if (headers.Opening) return String(headers.Opening);
  if (headers.ECO) return `ECO ${headers.ECO}`;
  const moves = (item.review?.records || []).slice(0, 6).map((record) => record.san).filter(Boolean);
  if (!moves.length) return 'Unclassified opening';
  return moves.map((move, index) => `${index % 2 === 0 ? `${Math.floor(index / 2) + 1}.` : ''}${move}`).join(' ');
}

export function buildPlayerGames(library = []) {
  return library.flatMap((item, index) => {
    const color = playerColorFor(item);
    const provider = providerFor(item);
    if (!color || !provider) return [];
    const headers = item.review?.headers || {};
    const rating = finite(color === 'w' ? headers.WhiteElo : headers.BlackElo);
    const opponentRating = finite(color === 'w' ? headers.BlackElo : headers.WhiteElo);
    const date = gameDateFor(headers);
    const moves = (item.review?.records || []).filter((record) => record.color === color);
    return [{
      id: item.id ?? index,
      title: item.title || `${headers.White || 'White'} vs ${headers.Black || 'Black'}`,
      username: usernameFor(item),
      provider,
      color,
      rating,
      opponentRating,
      date,
      timeControl: timeClassFor(headers.TimeControl),
      timeControlRaw: headers.TimeControl || '',
      result: resultFor(headers, color),
      opening: openingFor(item),
      accuracy: finite(item.review?.summaries?.[color]?.accuracy),
      moves,
      criticalMoves: moves.filter((record) => CRITICAL.has(record.classification?.type)).length
    }];
  });
}

function resultCounts(games) {
  return games.reduce((out, game) => {
    if (game.result) out[game.result] += 1;
    return out;
  }, { win: 0, draw: 0, loss: 0 });
}

function scorePercent(counts, total) {
  return total ? Math.round((counts.win + counts.draw * 0.5) / total * 100) : null;
}

export function accountSummary(games = []) {
  const counts = resultCounts(games);
  const resultGames = counts.win + counts.draw + counts.loss;
  const accuracies = games.map((game) => game.accuracy).filter((value) => Number.isFinite(value));
  const rated = games.filter((game) => Number.isFinite(game.rating) && Number.isFinite(game.date)).sort((a, b) => a.date - b.date);
  const latest = rated.length ? rated[rated.length - 1] : null;
  return {
    games: games.length,
    resultGames,
    counts,
    score: scorePercent(counts, resultGames),
    latestRating: latest?.rating ?? null,
    latestRatingDate: latest?.date ?? null,
    latestRatingUsername: latest?.username || '',
    latestRatingProvider: latest?.provider || '',
    latestRatingTimeControl: latest?.timeControl || '',
    averageAccuracy: accuracies.length ? Number((accuracies.reduce((sum, value) => sum + value, 0) / accuracies.length).toFixed(1)) : null
  };
}

export function openingBreakdown(games = []) {
  const grouped = new Map();
  for (const game of games) {
    if (!game.result) continue;
    const entry = grouped.get(game.opening) || { name: game.opening, games: 0, win: 0, draw: 0, loss: 0 };
    entry.games += 1;
    entry[game.result] += 1;
    grouped.set(game.opening, entry);
  }
  return [...grouped.values()]
    .map((entry) => ({
      ...entry,
      winRate: Math.round(entry.win / entry.games * 100),
      score: Math.round((entry.win + entry.draw * 0.5) / entry.games * 100)
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
    .slice(0, 6);
}

export function colorBreakdown(games = []) {
  return ['w', 'b'].map((color) => {
    const sideGames = games.filter((game) => game.color === color);
    const counts = resultCounts(sideGames);
    const total = counts.win + counts.draw + counts.loss;
    return {
      color,
      label: color === 'w' ? 'White' : 'Black',
      games: sideGames.length,
      ...counts,
      score: scorePercent(counts, total)
    };
  });
}

export function phaseBreakdown(games = []) {
  const phases = [
    { id: 'opening', label: 'Opening', from: 1, to: 10 },
    { id: 'middlegame', label: 'Middlegame', from: 11, to: 30 },
    { id: 'endgame', label: 'Endgame', from: 31, to: Infinity }
  ];
  return phases.map((phase) => {
    let moves = 0;
    let critical = 0;
    for (const game of games) {
      for (const move of game.moves) {
        const moveNumber = Number(move.moveNumber);
        if (!Number.isFinite(moveNumber) || moveNumber < phase.from || moveNumber > phase.to) continue;
        moves += 1;
        if (CRITICAL.has(move.classification?.type)) critical += 1;
      }
    }
    return { ...phase, moves, critical, rate: moves ? Math.round(critical / moves * 100) : null };
  });
}

export function playerAccounts(library = [], { lichessConnected = false } = {}) {
  const games = buildPlayerGames(library);
  return PLAYER_PROVIDERS.map((provider) => {
    const providerGames = games.filter((game) => game.provider === provider.id);
    const usernames = [...new Set(providerGames.map((game) => game.username).filter(Boolean))];
    const dated = providerGames.filter((game) => Number.isFinite(game.date)).sort((a, b) => b.date - a.date);
    const state = providerGames.length ? 'local' : provider.id === 'lichess' && lichessConnected ? 'token' : 'off';
    return {
      ...provider,
      usernames,
      games: providerGames.length,
      latestDate: dated.length ? dated[0].date : null,
      state
    };
  });
}

export function ratingSeries(games = [], { provider = 'all', timeControl = 'all', range = 'all' } = {}) {
  const selectedRange = PLAYER_RANGES.find((item) => item.id === range) || PLAYER_RANGES[PLAYER_RANGES.length - 1];
  const cutoff = selectedRange.days ? Date.now() - selectedRange.days * DAY : null;
  return games
    .filter((game) => Number.isFinite(game.rating) && Number.isFinite(game.date))
    .filter((game) => provider === 'all' || game.provider === provider)
    .filter((game) => timeControl === 'all' || game.timeControl === timeControl)
    .filter((game) => !cutoff || game.date >= cutoff)
    .sort((a, b) => a.date - b.date)
    .map((game) => ({
      date: game.date,
      rating: game.rating,
      result: game.result,
      opponentRating: game.opponentRating,
      username: game.username,
      provider: game.provider,
      timeControl: game.timeControl,
      title: game.title
    }));
}

// A linear fit is the estimate, and the dashed band is a 95% residual range
// around that fit. It is only offered for 20+ points from one account and one
// time control. A flat or falling slope is stated as such; the band never
// implies that the rating must rise.
export function ratingEstimate(points = [], { minPoints = RATING_ESTIMATE_MIN_POINTS } = {}) {
  if (!Array.isArray(points) || points.length < minPoints) return null;
  const first = points[0].date;
  const xs = points.map((point) => (point.date - first) / DAY);
  const ys = points.map((point) => point.rating);
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  const denominator = xs.reduce((sum, value) => sum + (value - meanX) ** 2, 0);
  if (!denominator) return null;
  const slope = xs.reduce((sum, value, index) => sum + (value - meanX) * (ys[index] - meanY), 0) / denominator;
  const intercept = meanY - slope * meanX;
  const residualStd = Math.sqrt(xs.reduce((sum, value, index) => sum + (ys[index] - (intercept + slope * value)) ** 2, 0) / Math.max(1, xs.length - 2));
  const margin = Math.max(35, 1.96 * residualStd);
  const fitted = points.map((point, index) => {
    const value = intercept + slope * xs[index];
    return { ...point, fitted: value, lower: value - margin, upper: value + margin };
  });
  const latest = fitted[fitted.length - 1];
  const slopePer30Days = slope * 30;
  const direction = Math.abs(slopePer30Days) < 5 ? 'flat' : slopePer30Days > 0 ? 'rising' : 'falling';
  const directionLabel = direction === 'flat' ? 'flat trend' : `${direction} trend`;
  return {
    margin,
    points: fitted,
    direction,
    directionLabel,
    slopePer30Days,
    latest,
    range: { min: latest.lower, max: latest.upper },
    label: `Estimate ${Math.round(latest.fitted)} (${Math.round(latest.lower)}–${Math.round(latest.upper)}), ${directionLabel}`
  };
}

export function pgnRatingSource(headers = {}) {
  const control = timeClassFor(headers.TimeControl);
  const label = PLAYER_TIME_CONTROLS.find((item) => item.id === control)?.label || 'Rating';
  return `PGN ${label}`;
}

export function formatAccountDate(timestamp) {
  if (!Number.isFinite(timestamp)) return 'No dated games';
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(timestamp));
}

export function formatRatingDate(timestamp) {
  if (!Number.isFinite(timestamp)) return 'No date';
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(timestamp));
}
