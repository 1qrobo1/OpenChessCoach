export const SYNC_IMPORT_LIMIT = 100;
export const SYNC_AUTO_REVIEW_LIMIT = 100;

export const SYNC_IMPORT_MIN = 10;
export const SYNC_IMPORT_MAX = 1000;
export const FULL_ACCOUNT_SYNC_LIMIT = 4000;

export const REVIEW_NEXT_MIN = 1;
export const REVIEW_NEXT_MAX = 500;

export const SYNC_PREFERENCES_KEY = 'openchesscoach.syncPreferences';
export const SYNC_PREFERENCES_EVENT = 'openchesscoach:sync-preferences';

export const SYNC_AMOUNT_PRESETS = Object.freeze([
  { label: '25', value: 25 },
  { label: '100', value: 100 },
  { label: '250', value: 250 },
  { label: '500', value: 500 }
]);

export const REVIEW_NEXT_PRESETS = Object.freeze([
  { label: '10', value: 10 },
  { label: '25', value: 25 },
  { label: '50', value: 50 },
  { label: '100', value: 100 },
  { label: '250', value: 250 }
]);

export const DEFAULT_SYNC_PREFERENCES = Object.freeze({
  syncMode: 'recent',
  syncAmount: SYNC_IMPORT_LIMIT,
  reviewNextCount: SYNC_AUTO_REVIEW_LIMIT
});

function clampInt(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

export function normalizeSyncPreferences(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const syncMode = input.syncMode === 'full' ? 'full' : 'recent';
  const syncAmount = clampInt(input.syncAmount, SYNC_IMPORT_MIN, SYNC_IMPORT_MAX, SYNC_IMPORT_LIMIT);
  const reviewNextCount = clampInt(input.reviewNextCount, REVIEW_NEXT_MIN, REVIEW_NEXT_MAX, SYNC_AUTO_REVIEW_LIMIT);
  return { syncMode, syncAmount, reviewNextCount };
}

export function readSyncPreferences() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SYNC_PREFERENCES };
    const raw = JSON.parse(localStorage.getItem(SYNC_PREFERENCES_KEY) || '{}');
    return normalizeSyncPreferences(raw);
  } catch (_error) {
    return { ...DEFAULT_SYNC_PREFERENCES };
  }
}

export function saveSyncPreferences(patch = {}) {
  const next = normalizeSyncPreferences({ ...readSyncPreferences(), ...(patch && typeof patch === 'object' ? patch : {}) });
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SYNC_PREFERENCES_KEY, JSON.stringify(next));
    }
  } catch (_error) { /* session-only */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SYNC_PREFERENCES_EVENT, { detail: next }));
  }
  return next;
}

export function resolveImportRequestConfig(preferences = readSyncPreferences()) {
  const prefs = normalizeSyncPreferences(preferences);
  if (prefs.syncMode === 'full') {
    return {
      fullAccount: true,
      limit: FULL_ACCOUNT_SYNC_LIMIT,
      scope: 'full'
    };
  }
  return {
    fullAccount: false,
    limit: prefs.syncAmount,
    scope: prefs.syncAmount > 200 ? 'extended' : 'recent'
  };
}

/**
 * Deterministic browser CPU, memory, and rate-limit impact assessment for
 * account sync scope and batch engine review size.
 */
export function assessSyncComputeUsage({
  syncMode = 'recent',
  syncAmount = SYNC_IMPORT_LIMIT,
  reviewNextCount = SYNC_AUTO_REVIEW_LIMIT,
  depth = 14
} = {}) {
  const prefs = normalizeSyncPreferences({ syncMode, syncAmount, reviewNextCount });
  const safeDepth = clampInt(depth, 4, 30, 14);
  const secondsPerGame = safeDepth <= 10 ? 2.5 : safeDepth <= 14 ? 6 : safeDepth <= 18 ? 14 : 28;
  const estimatedMinutes = Math.max(1, Math.round((prefs.reviewNextCount * secondsPerGame) / 60));

  const warnings = [];
  let severity = 0;

  if (prefs.syncMode === 'full') {
    severity = Math.max(severity, 2);
    warnings.push(
      `Full account sync downloads your complete Chess.com/Lichess archive (up to ${FULL_ACCOUNT_SYNC_LIMIT.toLocaleString()} games cached locally), which can take several minutes, increase browser storage usage, and trigger provider rate limits.`
    );
  } else if (prefs.syncAmount >= 500) {
    severity = Math.max(severity, 2);
    warnings.push(
      `Syncing ${prefs.syncAmount} games per account pulls multiple archive pages and can trigger provider rate limits or slow initial import.`
    );
  } else if (prefs.syncAmount >= 250) {
    severity = Math.max(severity, 1);
    warnings.push(
      `Syncing ${prefs.syncAmount} games takes longer than the default 100 and uses extra browser storage.`
    );
  }

  const engineWorkScore = prefs.reviewNextCount * safeDepth;
  if (prefs.reviewNextCount >= 250 || engineWorkScore >= 3600) {
    severity = 3;
    warnings.push(
      `Reviewing ${prefs.reviewNextCount} games locally at depth ${safeDepth} (~${estimatedMinutes} min) sustains heavy Stockfish WASM CPU load, fan spin, and battery drain.`
    );
  } else if (prefs.reviewNextCount >= 100 || engineWorkScore >= 1400) {
    severity = Math.max(severity, prefs.syncMode === 'full' ? 3 : 2);
    warnings.push(
      `Batch reviewing ${prefs.reviewNextCount} games at depth ${safeDepth} (~${estimatedMinutes} min) uses sustained local CPU; keep the tab open or use Fast depth (10).`
    );
  } else if (prefs.reviewNextCount >= 50) {
    severity = Math.max(severity, 1);
    warnings.push(
      `Batch reviewing ${prefs.reviewNextCount} games at depth ${safeDepth} (~${estimatedMinutes} min) will keep your local engine busy in the background.`
    );
  }

  const levels = ['low', 'moderate', 'high', 'extreme'];
  const level = levels[Math.min(3, severity)];
  const title = level === 'extreme'
    ? 'Heavy compute & storage warning'
    : level === 'high'
      ? 'High compute usage warning'
      : level === 'moderate'
        ? 'Moderate compute usage'
        : 'Light compute usage';

  return {
    level,
    title,
    estimatedMinutes,
    warnings,
    needsWarning: level !== 'low',
    isDanger: level === 'extreme'
  };
}

function gameReviewKey(game) {
  if (!game || typeof game !== 'object') return '';
  return String(game.sourceKey || game.key || '').trim();
}

/**
 * Pick up to `limit` unreviewed games to auto-review after syncing accounts.
 * Newly synced games come first (preserving newest-first order), followed by
 * any remaining unreviewed games when `includeExisting` is true.
 */
export function selectAutoReviewTargets({
  syncedGames = [],
  allGames = [],
  reviewedKeys = new Set(),
  limit = SYNC_AUTO_REVIEW_LIMIT,
  includeExisting = false
} = {}) {
  const cap = Math.max(0, Math.floor(Number(limit) || 0));
  if (!cap) return [];
  const reviewed = reviewedKeys instanceof Set ? reviewedKeys : new Set(reviewedKeys || []);
  const seen = new Set();
  const targets = [];

  const consider = (list) => {
    for (const game of Array.isArray(list) ? list : []) {
      if (targets.length >= cap) return;
      if (!game || !String(game.pgn || '').trim()) continue;
      const key = gameReviewKey(game);
      if (key && (reviewed.has(key) || seen.has(key))) continue;
      if (key) seen.add(key);
      targets.push(game);
    }
  };

  consider(syncedGames);
  if (includeExisting) consider(allGames);
  return targets;
}
