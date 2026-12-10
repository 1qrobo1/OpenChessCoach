import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHESSCOM_HISTORY_MONTHS, CHESSCOM_OLDER_HISTORY_MONTHS, RATING_CACHE_KEY,
  RATING_SYNC_TIMEOUT_MS, RATING_SETTINGS_KEY, RATING_TIME_CONTROLS, accountById, archiveCoverage,
  deriveAccountRows, deriveRatingView, emptyHistory, filterHistoryRange, historyFor, historyStats,
  labelError, makeAccount, mergeHistory, normalizeAccountTag, normalizeSettings, normalizeUsername,
  orderedAccounts, parseChesscomMonth, parseChesscomStats, parseLichessProfile, parseLichessRatingHistory,
  planOlderArchiveMonths, providerById, providerRefreshMs, ratingErrorMessage, ratingFor,
  recentArchiveMonths, removeAccountState, logLichessHistoryDiagnostics, summarizeLichessHistory, syncBackoffMs,
  usernameError
} from './rating.js';

function readJSON(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (_error) {
    return {};
  }
}

function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_error) { return false; }
}

export function compactRatingCacheForStorage(cache, maxPointsPerControl = 1200) {
  const cap = Math.max(50, Math.floor(Number(maxPointsPerControl) || 1200));
  const next = {};
  for (const [id, entry] of Object.entries(cache && typeof cache === 'object' ? cache : {})) {
    if (!entry || typeof entry !== 'object') continue;
    const history = {};
    for (const control of RATING_TIME_CONTROLS) {
      const points = Array.isArray(entry.history?.[control]) ? entry.history[control] : [];
      const slice = points.length > cap ? points.slice(-cap) : points;
      history[control] = slice.map((point) => {
        const compact = {
          date: Number(point.date),
          rating: Math.round(Number(point.rating)),
          timeControl: control
        };
        if (point.result) compact.result = point.result;
        if (Number.isFinite(Number(point.opponentRating))) compact.opponentRating = Math.round(Number(point.opponentRating));
        if (point.opponent) compact.opponent = point.opponent;
        if (point.gameId) compact.gameId = point.gameId;
        return compact;
      });
    }
    next[id] = {
      ...entry,
      history
    };
  }
  return next;
}

function writeRatingCache(cache) {
  const compacted = compactRatingCacheForStorage(cache, 1200);
  if (writeJSON(RATING_CACHE_KEY, compacted)) return;
  const tight = compactRatingCacheForStorage(cache, 350);
  writeJSON(RATING_CACHE_KEY, tight);
}

function readableCache(raw) {
  const next = {};
  for (const [id, entry] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!entry || typeof entry !== 'object' || !entry.provider) continue;
    if (!Number.isFinite(Number(entry.lastSynced))) continue;
    const history = emptyHistory();
    for (const control of RATING_TIME_CONTROLS) {
      const points = Array.isArray(entry.history?.[control]) ? entry.history[control] : [];
      history[control] = points
        .filter((point) => Number.isFinite(Number(point?.date)) && Number.isFinite(Number(point?.rating)))
        .map((point) => ({ ...point, date: Number(point.date), rating: Math.round(Number(point.rating)) }))
        .sort((a, b) => a.date - b.date);
    }
    next[id] = {
      provider: String(entry.provider),
      username: normalizeUsername(entry.username),
      ratings: entry.ratings && typeof entry.ratings === 'object' ? entry.ratings : {},
      stats: entry.stats && typeof entry.stats === 'object' ? entry.stats : {},
      history,
      months: entry.months && typeof entry.months === 'object' ? entry.months : {},
      archiveUrls: Array.isArray(entry.archiveUrls) ? entry.archiveUrls.filter((url) => typeof url === 'string') : [],
      olderLoadedAt: Number(entry.olderLoadedAt) || null,
      lastSynced: Number(entry.lastSynced),
      lastAttempt: Number(entry.lastAttempt) || Number(entry.lastSynced),
      profileUrl: String(entry.profileUrl || '')
    };
  }
  return next;
}

function readSettings() {
  return normalizeSettings(readJSON(RATING_SETTINGS_KEY));
}

function readCache() {
  return readableCache(readJSON(RATING_CACHE_KEY));
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    let timer = null;
    const onAbort = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      reject(new DOMException('Aborted', 'AbortError'));
    };
    timer = setTimeout(() => {
      timer = null;
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isSameOriginApiUrl(url) {
  return String(url || '').startsWith('/');
}

async function fetchJSON(url, signal, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    credentials: isSameOriginApiUrl(url) ? 'same-origin' : 'omit',
    signal
  });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  try {
    return await response.json();
  } catch (_parseError) {
    const error = new Error('Unexpected non-JSON response');
    error.nonJson = true;
    throw error;
  }
}

function shouldFallbackFromChesscomProxy(error, signal) {
  if (!error || error?.name === 'AbortError' || signal?.aborted) return false;
  // Never mask genuine 404 (unknown username) or 429 (provider rate limit).
  if (error.status === 404 || error.status === 429) return false;
  // Any other proxy failure means the proxy cannot answer: a network or CORS
  // error, a server error, or this static build's 501 "no API" reply. Chess.com
  // allows direct browser reads, so use them instead of failing the sync.
  return true;
}

function monthKeyNow(now = Date.now()) {
  const date = new Date(now);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function resolveChesscomUrl(rawUrl, useProxy = false) {
  if (!useProxy) return rawUrl;
  const text = String(rawUrl || '');
  const statsMatch = text.match(/^https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/stats$/i);
  if (statsMatch) return `/api/rating/chesscom/${statsMatch[1]}/stats`;
  const archivesMatch = text.match(/^https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/games\/archives$/i);
  if (archivesMatch) return `/api/rating/chesscom/${archivesMatch[1]}/archives`;
  const monthMatch = text.match(/^https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/games\/(\d{4})\/(\d{1,2})$/i);
  if (monthMatch) return `/api/rating/chesscom/${monthMatch[1]}/archives/${monthMatch[2]}/${monthMatch[3].padStart(2, '0')}`;
  return rawUrl;
}

// Same-origin Worker route that reads public Chess.com data for the browser
// when the browser itself is blocked (CORS, corporate proxy, cloud network).
export function chesscomWorkerProxyUrl(directUrl) {
  return `/api/chesscom?url=${encodeURIComponent(directUrl)}`;
}

// Chess.com transport chain: hosted API proxy, then Chess.com directly, then
// the site Worker. Each success fixes the transport for the rest of the sync,
// so a whole history load makes one failed attempt at most.
function createChesscomFetch(fetchImpl, signal, useProxyOverride) {
  let transport = typeof useProxyOverride === 'boolean'
    ? (useProxyOverride ? 'api' : 'direct')
    : (shouldUseChesscomProxy(fetchImpl) ? 'api' : 'direct');
  const canUseWorker = typeof window !== 'undefined' && fetchImpl === fetch;

  return async (directUrl) => {
    if (transport === 'direct') return fetchJSON(directUrl, signal, fetchImpl);
    if (transport === 'worker') return fetchJSON(chesscomWorkerProxyUrl(directUrl), signal, fetchImpl);

    const proxiedUrl = resolveChesscomUrl(directUrl, true);
    if (proxiedUrl === directUrl) {
      transport = 'direct';
    } else {
      try {
        return await fetchJSON(proxiedUrl, signal, fetchImpl);
      } catch (error) {
        if (!shouldFallbackFromChesscomProxy(error, signal)) throw error;
      }
    }

    try {
      const direct = await fetchJSON(directUrl, signal, fetchImpl);
      transport = 'direct';
      return direct;
    } catch (directError) {
      if (!canUseWorker || directError?.status === 404 || directError?.status === 429) throw directError;
      transport = 'worker';
      try {
        return await fetchJSON(chesscomWorkerProxyUrl(directUrl), signal, fetchImpl);
      } catch (_workerError) {
        transport = 'api';
        throw directError;
      }
    }
  };
}

function shouldUseChesscomProxy(fetchImpl) {
  return typeof window !== 'undefined' && fetchImpl === fetch;
}

// Chess.com: stats first, then every needed monthly archive, newest first.
// Months already cached are skipped except the current month. The loop is
// strictly serial and yields between requests; a 429 stops the account and
// backs off without discarding the cache.
export async function syncChesscom(account, existing, signal, { fetchImpl = fetch, wait = sleep, monthsLimit = CHESSCOM_HISTORY_MONTHS, useProxy: useProxyOverride } = {}) {
  const lowerUsername = String(account.username || '').trim().toLowerCase();
  const fetchChesscom = createChesscomFetch(fetchImpl, signal, useProxyOverride);
  const statsRawUrl = `https://api.chess.com/pub/player/${encodeURIComponent(lowerUsername)}/stats`;
  const stats = parseChesscomStats(await fetchChesscom(statsRawUrl), account.username);
  await wait(250, signal);
  const archivesRawUrl = `https://api.chess.com/pub/player/${encodeURIComponent(lowerUsername)}/games/archives`;
  const archiveData = await fetchChesscom(archivesRawUrl);
  if (!Array.isArray(archiveData?.archives)) throw new Error('Chess.com returned no monthly archives.');
  const months = recentArchiveMonths(archiveData.archives, monthsLimit);
  const existingMonths = existing?.months || {};
  const currentKey = monthKeyNow();
  const collectedPoints = [];
  const fetchedMonths = { ...existingMonths };
  let fetchedCount = 0;
  for (const archive of months) {
    if (existingMonths[archive.key] && archive.key !== currentKey) continue;
    await wait(200, signal);
    let data = null;
    try {
      data = await fetchChesscom(archive.url);
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) throw error;
      if (error?.status === 502 || error?.status === 503 || error?.status === 504) {
        await wait(600, signal);
        try {
          data = await fetchChesscom(archive.url);
        } catch (retryError) {
          if (fetchedCount > 0) break;
          throw retryError;
        }
      } else if (fetchedCount > 0) {
        // Keep already-synced recent months instead of discarding the whole account sync.
        break;
      } else {
        throw error;
      }
    }
    if (!data) continue;
    const monthPoints = parseChesscomMonth(data, account.username);
    for (let i = 0; i < monthPoints.length; i += 1) collectedPoints.push(monthPoints[i]);
    fetchedMonths[archive.key] = Date.now();
    fetchedCount += 1;
  }
  const history = mergeHistory(existing?.history || emptyHistory(), collectedPoints);
  return {
    provider: 'chesscom',
    username: account.username,
    ratings: stats.ratings,
    stats: stats.stats,
    history,
    months: fetchedMonths,
    archiveUrls: archiveData.archives,
    lastSynced: Date.now(),
    lastAttempt: Date.now(),
    profileUrl: stats.profileUrl
  };
}

// Older Chess.com months are loaded in bounded, serial chunks. Each completed
// month is handed to the caller before the next request so a later 429 keeps
// the months already fetched. The current month is only refreshed by the regular
// sync path, never by this older-history path.
export async function syncChesscomOlder(account, existing, signal, {
  fetchImpl = fetch, wait = sleep, limit = CHESSCOM_OLDER_HISTORY_MONTHS, onProgress, onMonth, useProxy: useProxyOverride
} = {}) {
  if (!existing) throw new Error('Sync the account once before loading older history.');
  const lowerUsername = String(account.username || '').trim().toLowerCase();
  const fetchChesscom = createChesscomFetch(fetchImpl, signal, useProxyOverride);
  let archiveUrls = Array.isArray(existing.archiveUrls) ? existing.archiveUrls : [];
  if (!archiveUrls.length) {
    const archivesRawUrl = `https://api.chess.com/pub/player/${encodeURIComponent(lowerUsername)}/games/archives`;
    const archiveData = await fetchChesscom(archivesRawUrl);
    if (!Array.isArray(archiveData?.archives)) throw new Error('Chess.com returned no monthly archives.');
    archiveUrls = archiveData.archives;
  }
  const months = planOlderArchiveMonths(archiveUrls, existing.months, limit);
  if (!months.length) return { ...existing, archiveUrls, olderLoadedAt: Date.now() };
  let history = mergeHistory(existing.history, []);
  const fetchedMonths = { ...(existing.months || {}) };
  onProgress?.({ done: 0, total: months.length });
  for (let index = 0; index < months.length; index += 1) {
    const archive = months[index];
    await wait(300, signal);
    const data = await fetchChesscom(archive.url);
    history = mergeHistory(history, parseChesscomMonth(data, account.username));
    fetchedMonths[archive.key] = Date.now();
    onMonth?.({ history, months: fetchedMonths });
    onProgress?.({ done: index + 1, total: months.length, key: archive.key });
  }
  return { ...existing, archiveUrls, history, months: fetchedMonths, olderLoadedAt: Date.now() };
}

// Lichess: current perfs plus the full rating-history response. Two serial
// requests per account. History points carry no game result.
export async function syncLichess(account, signal, { fetchImpl = fetch, wait = sleep } = {}) {
  const profile = parseLichessProfile(await fetchJSON(`https://lichess.org/api/user/${encodeURIComponent(account.username)}`, signal, fetchImpl), account.username);
  await wait(300, signal);
  const historyData = await fetchJSON(`https://lichess.org/api/user/${encodeURIComponent(account.username)}/rating-history`, signal, fetchImpl);
  const parsed = parseLichessRatingHistory(historyData);
  logLichessHistoryDiagnostics(historyData, parsed, profile, {
    dev: import.meta.env?.DEV === true,
    redact: [account.username]
  });
  return {
    provider: 'lichess',
    username: account.username,
    ratings: { ...parsed.ratings, ...profile.ratings },
    stats: profile.stats,
    history: parsed.history,
    months: {},
    archiveUrls: [],
    lastSynced: Date.now(),
    lastAttempt: Date.now(),
    profileUrl: profile.profileUrl
  };
}

async function syncProvider(account, existing, signal) {
  if (account.provider === 'chesscom') return syncChesscom(account, existing, signal);
  if (account.provider === 'lichess') return syncLichess(account, signal);
  throw new Error('Unknown rating provider.');
}

export function useAccountSync(progress) {
  const [settings, setSettings] = useState(readSettings);
  const [cache, setCache] = useState(readCache);
  const [statuses, setStatuses] = useState({});
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [now, setNow] = useState(() => Date.now());
  const stateRef = useRef({ settings, cache, statuses, online });
  const inflightRef = useRef({});
  const olderRef = useRef({});
  const mountedRef = useRef(true);
  stateRef.current = { settings, cache, statuses, online };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      Object.values(inflightRef.current).forEach((task) => task?.controller?.abort?.());
      Object.values(olderRef.current).forEach((task) => task?.controller?.abort?.());
    };
  }, []);

  useEffect(() => { writeJSON(RATING_SETTINGS_KEY, settings); }, [settings]);
  const cacheFlushTimerRef = useRef(null);
  useEffect(() => {
    cacheFlushTimerRef.current = setTimeout(() => {
      cacheFlushTimerRef.current = null;
      writeRatingCache(stateRef.current.cache);
    }, 350);
    return () => {
      if (cacheFlushTimerRef.current !== null) {
        clearTimeout(cacheFlushTimerRef.current);
        cacheFlushTimerRef.current = null;
      }
    };
  }, [cache]);

  useEffect(() => {
    const flush = () => {
      if (cacheFlushTimerRef.current !== null) {
        clearTimeout(cacheFlushTimerRef.current);
        cacheFlushTimerRef.current = null;
      }
      writeRatingCache(stateRef.current.cache);
    };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); };
  }, []);

  const setStatus = useCallback((id, patch) => {
    setStatuses((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  }, []);

  const commitSettings = useCallback((next) => {
    stateRef.current.settings = next;
    setSettings(next);
  }, []);

  const syncAccount = useCallback(async (id, { force = false } = {}) => {
    const { settings: currentSettings, cache: currentCache, statuses: currentStatuses } = stateRef.current;
    const account = accountById(currentSettings, id);
    if (!account) return null;
    const provider = providerById(account.provider);
    if (!provider) return null;
    if (inflightRef.current[id]) return inflightRef.current[id].promise;

    const cached = currentCache[id] || null;
    const status = currentStatuses[id] || {};
    const timestamp = Date.now();
    if (!force && cached && timestamp - cached.lastSynced < providerRefreshMs(account.provider)) {
      setStatus(id, { state: 'connected', error: '', nextRetryAt: 0, failures: 0 });
      return cached;
    }
    if (!force && status.nextRetryAt && timestamp < status.nextRetryAt) return cached;

    const task = { controller: new AbortController(), promise: null };
    inflightRef.current[id] = task;
    task.promise = (async () => {
      setStatus(id, { state: 'syncing', error: '', lastAttempt: timestamp, lastSuccess: status.lastSuccess || 0 });
      const timer = setTimeout(() => task.controller.abort(), RATING_SYNC_TIMEOUT_MS);
      try {
        const entry = await syncProvider(account, cached, task.controller.signal);
        clearTimeout(timer);
        if (!mountedRef.current) return entry;
        if (!accountById(stateRef.current.settings, id)) return null;
        setCache((current) => ({ ...current, [id]: entry }));
        setStatus(id, { state: 'connected', error: '', failures: 0, nextRetryAt: 0, lastSuccess: entry.lastSynced, historyState: 'idle', historyError: '', historyProgress: null });
        return entry;
      } catch (error) {
        clearTimeout(timer);
        if (error.name === 'AbortError' && !mountedRef.current) return null;
        if (!mountedRef.current) return null;
        if (!accountById(stateRef.current.settings, id)) return null;
        const failures = (status.failures || 0) + 1;
        const rateLimited = error.status === 429;
        const fallback = error instanceof TypeError ? '' : error.message;
        const message = error.name === 'AbortError'
          ? `${provider.label} did not answer in time.`
          : ratingErrorMessage(account.provider, error.status, account.username, fallback);
        setStatus(id, {
          state: 'error', error: message, failures, lastAttempt: Date.now(),
          nextRetryAt: Date.now() + syncBackoffMs(failures, { rateLimited })
        });
        return null;
      } finally {
        delete inflightRef.current[id];
      }
    })();
    return task.promise;
  }, [setStatus]);

  // One queue for every provider request. Initial load, the timer, a manual
  // refresh and a newly added account must not overlap: Chess.com asks for
  // serial access and Lichess allows one request at a time.
  const syncQueueRef = useRef(Promise.resolve());
  const enqueue = useCallback((task) => {
    const run = syncQueueRef.current.then(task, task);
    syncQueueRef.current = run.catch(() => {});
    return run;
  }, []);

  const syncDue = useCallback(({ force = false } = {}) => enqueue(async () => {
    const { settings: currentSettings, cache: currentCache, statuses: currentStatuses } = stateRef.current;
    for (const account of orderedAccounts(currentSettings).accounts) {
      const status = currentStatuses[account.id] || {};
      const cached = currentCache[account.id];
      const fresh = cached && Date.now() - cached.lastSynced < providerRefreshMs(account.provider);
      if (!force && fresh) continue;
      if (!force && status.nextRetryAt && Date.now() < status.nextRetryAt) continue;
      await syncAccount(account.id, { force });
    }
  }), [enqueue, syncAccount]);

  useEffect(() => {
    const timer = setTimeout(() => { syncDue(); }, 250);
    return () => clearTimeout(timer);
  }, [syncDue]);

  const hasAccounts = settings.accounts.length > 0;
  useEffect(() => {
    if (!hasAccounts) return undefined;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setNow(Date.now());
      if (!stateRef.current.online) return;
      syncDue();
    }, 60_000);
    return () => clearInterval(timer);
  }, [hasAccounts, syncDue]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      setNow(Date.now());
      syncDue();
    };
    const onOffline = () => { setOnline(false); setNow(Date.now()); };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setNow(Date.now());
      syncDue();
    };
    const onStorage = (event) => {
      if (event.key === RATING_SETTINGS_KEY) setSettings(readSettings());
      if (event.key === RATING_CACHE_KEY) setCache(readCache());
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', onStorage);
    };
  }, [syncDue]);

  const addAccount = useCallback(async ({ provider, username, label, tag }) => {
    const account = makeAccount({ provider, username, label, tag });
    if (!account) return { ok: false, error: usernameError(username) || 'Choose a provider and username.' };
    if (accountById(stateRef.current.settings, account.id)) return { ok: false, error: 'That account is already connected.' };
    const next = {
      ...stateRef.current.settings,
      accounts: [...stateRef.current.settings.accounts, account],
      primaryId: stateRef.current.settings.primaryId || account.id
    };
    commitSettings(next);
    // Start the import immediately; the row status reports progress and the
    // form does not have to stay busy while a first chess.com history loads.
    void enqueue(() => syncAccount(account.id, { force: true }));
    return { ok: true, account };
  }, [commitSettings, enqueue, syncAccount]);

  const updateAccountLabel = useCallback((id, label) => {
    const error = labelError(label);
    if (error) return { ok: false, error };
    const clean = String(label).trim().slice(0, 32);
    const next = {
      ...stateRef.current.settings,
      accounts: stateRef.current.settings.accounts.map((account) => account.id === id ? { ...account, label: clean } : account)
    };
    commitSettings(next);
    return { ok: true };
  }, [commitSettings]);

  const updateAccountTag = useCallback((id, tag) => {
    const clean = normalizeAccountTag(tag);
    const next = {
      ...stateRef.current.settings,
      accounts: stateRef.current.settings.accounts.map((account) => account.id === id ? { ...account, tag: clean } : account)
    };
    commitSettings(next);
    return { ok: true };
  }, [commitSettings]);

  const setIncludeInStats = useCallback((id, includeInStats) => {
    const current = stateRef.current.settings;
    const accounts = current.accounts.map((account) => account.id === id
      ? { ...account, includeInStats: includeInStats !== false }
      : account);
    const next = {
      ...current,
      accounts,
      statsScope: includeInStats === false && current.statsScope === id ? 'all' : current.statsScope
    };
    commitSettings(next);
    return { ok: true };
  }, [commitSettings]);

  const setStatsScope = useCallback((scope) => {
    const current = stateRef.current.settings;
    if (scope !== 'all') {
      const account = accountById(current, scope);
      if (!account || account.includeInStats === false) return;
    }
    commitSettings({ ...current, statsScope: scope === 'all' ? 'all' : scope });
  }, [commitSettings]);

  const removeAccount = useCallback((id) => {
    inflightRef.current[id]?.controller?.abort?.();
    olderRef.current[id]?.controller?.abort?.();
    delete inflightRef.current[id];
    delete olderRef.current[id];
    const next = removeAccountState(stateRef.current.settings, stateRef.current.cache, stateRef.current.statuses, id);
    commitSettings(next.settings);
    setCache(next.cache);
    setStatuses(next.statuses);
  }, [commitSettings]);

  const setPrimary = useCallback((id) => {
    if (!accountById(stateRef.current.settings, id)) return;
    commitSettings({ ...stateRef.current.settings, primaryId: id });
  }, [commitSettings]);

  const setTimeControl = useCallback((id) => {
    if (!RATING_TIME_CONTROLS.includes(id)) return;
    commitSettings({ ...stateRef.current.settings, timeControl: id });
  }, [commitSettings]);

  const refresh = useCallback((id) => {
    if (id) return enqueue(() => syncAccount(id, { force: true }));
    return syncDue({ force: true });
  }, [enqueue, syncAccount, syncDue]);

  const loadOlderHistory = useCallback((id) => {
    const account = accountById(stateRef.current.settings, id);
    if (!account || account.provider !== 'chesscom') return Promise.resolve(null);
    if (!stateRef.current.cache[id]) return Promise.resolve(null);
    if (Number(stateRef.current.statuses[id]?.nextRetryAt) > Date.now()) return Promise.resolve(null);
    if (olderRef.current[id]) return olderRef.current[id].promise;
    const task = { controller: new AbortController(), promise: null };
    olderRef.current[id] = task;
    task.promise = enqueue(async () => {
      setStatus(id, { historyState: 'loading', historyError: '', historyProgress: { done: 0, total: 0 } });
      const timer = setTimeout(() => task.controller.abort(), RATING_SYNC_TIMEOUT_MS);
      try {
        const entry = await syncChesscomOlder(account, stateRef.current.cache[id], task.controller.signal, {
          onProgress: (historyProgress) => setStatus(id, { historyProgress }),
          onMonth: ({ history, months }) => setCache((current) => {
            const base = current[id];
            if (!base) return current;
            return { ...current, [id]: { ...base, history, months } };
          })
        });
        clearTimeout(timer);
        if (!mountedRef.current) return null;
        if (!accountById(stateRef.current.settings, id)) return null;
        setCache((current) => (current[id] ? { ...current, [id]: entry } : current));
        setStatus(id, { historyState: 'done', historyError: '', historyProgress: null });
        return entry;
      } catch (error) {
        clearTimeout(timer);
        if (!mountedRef.current) return null;
        if (!accountById(stateRef.current.settings, id)) return null;
        if (error.name === 'AbortError') {
          setStatus(id, { historyState: 'cancelled', historyError: '', historyProgress: null });
          return null;
        }
        const fallback = error instanceof TypeError ? '' : error.message;
        const message = ratingErrorMessage(account.provider, error.status, account.username, fallback);
        setStatus(id, {
          historyState: 'error', historyError: message, historyProgress: null,
          nextRetryAt: Date.now() + syncBackoffMs(1, { rateLimited: error.status === 429 })
        });
        return null;
      } finally {
        delete olderRef.current[id];
      }
    });
    return task.promise;
  }, [enqueue, setStatus]);

  const cancelHistory = useCallback((id) => {
    const task = olderRef.current[id];
    if (!task) return;
    task.controller.abort();
    setStatus(id, { historyState: 'cancelling' });
  }, [setStatus]);

  const restoreSettings = useCallback((next) => {
    const normalized = normalizeSettings(next);
    const allowed = new Set(normalized.accounts.map((account) => account.id));
    for (const [id, task] of Object.entries(inflightRef.current)) {
      if (allowed.has(id)) continue;
      task.controller?.abort?.();
      delete inflightRef.current[id];
    }
    for (const [id, task] of Object.entries(olderRef.current)) {
      if (allowed.has(id)) continue;
      task.controller?.abort?.();
      delete olderRef.current[id];
    }
    commitSettings(normalized);
    setCache((current) => Object.fromEntries(Object.entries(current).filter(([id]) => allowed.has(id))));
    setStatuses((current) => Object.fromEntries(Object.entries(current).filter(([id]) => allowed.has(id))));
  }, [commitSettings]);

  const clearAllAccountData = useCallback(() => {
    for (const task of [...Object.values(inflightRef.current), ...Object.values(olderRef.current)]) {
      task.controller?.abort?.();
    }
    inflightRef.current = {};
    olderRef.current = {};
    try {
      localStorage.removeItem(RATING_SETTINGS_KEY);
      localStorage.removeItem(RATING_CACHE_KEY);
    } catch (_error) { /* State below still clears the visible account data. */ }
    commitSettings(normalizeSettings({}));
    setCache({});
    setStatuses({});
  }, [commitSettings]);

  const historyCoverage = useCallback((id) => archiveCoverage(cache[id]), [cache]);

  const view = useMemo(
    () => deriveRatingView({ settings, cache, statuses, progress, now, online }),
    [settings, cache, statuses, progress, now, online]
  );

  const rows = useMemo(
    () => deriveAccountRows(settings, cache, statuses, { online, now, timeControl: settings.timeControl }),
    [settings, cache, statuses, online, now]
  );

  const primary = useMemo(() => orderedAccounts(settings).primary, [settings]);
  const syncing = Object.values(statuses).some((status) => status?.state === 'syncing') || view.state === 'syncing';

  const accountHistory = useCallback((id, control = settings.timeControl, { range = 'all' } = {}) => {
    return filterHistoryRange(historyFor(cache[id], control), range);
  }, [cache, settings.timeControl]);

  const accountStats = useCallback((id, control = settings.timeControl) => {
    return historyStats(historyFor(cache[id], control));
  }, [cache, settings.timeControl]);

  const accountRating = useCallback((id, control = settings.timeControl) => {
    return ratingFor(cache[id], control);
  }, [cache, settings.timeControl]);

  return {
    settings,
    accounts: settings.accounts,
    primaryId: settings.primaryId,
    primary,
    timeControl: settings.timeControl,
    cache,
    statuses,
    online,
    now,
    view,
    rows,
    syncing,
    addAccount,
    updateAccountLabel,
    updateAccountTag,
    setIncludeInStats,
    setStatsScope,
    removeAccount,
    setPrimary,
    setTimeControl,
    refresh,
    restoreSettings,
    clearAllAccountData,
    loadOlderHistory,
    cancelHistory,
    historyCoverage,
    accountHistory,
    accountStats,
    accountRating
  };
}
