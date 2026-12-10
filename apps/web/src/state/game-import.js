import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { importPublicGames } from '../api/client.js';
import {
  accountDisplayName, gameFromPgn, gameIdentityKeys, persistGameSyncState, readGameSyncState
} from './game-library.js';
import { resolveImportRequestConfig } from './sync-auto-review.js';

const AUTO_REFRESH_MS = 2 * 60_000;

function yieldToBrowser() {
  return new Promise((resolve) => { window.setTimeout(resolve, 0); });
}

function isOfflineError(error) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return error?.name === 'TypeError' && /fetch|network|load failed/i.test(String(error?.message || ''));
}

function isRateLimited(error) {
  return Number(error?.status) === 429 || /rate.?limit|too many requests|429/i.test(String(error?.message || ''));
}

function readableSyncError(error) {
  const message = String(error?.message || '').trim();
  if (!message) return 'The provider did not answer.';
  return message.replace(/^Chess\.com import failed:\s*/i, '').replace(/^Lichess import failed:\s*/i, '');
}

function initialStatuses() {
  const stored = readGameSyncState();
  const accounts = stored?.accounts && typeof stored.accounts === 'object' ? stored.accounts : {};
  const clean = {};
  for (const [id, status] of Object.entries(accounts)) {
    if (!status || typeof status !== 'object') continue;
    clean[id] = status.state === 'importing'
      ? { ...status, state: 'connected', error: '' }
      : status;
  }
  return clean;
}

/**
 * Import the recent archive for every connected account. This deliberately
 * reuses the existing provider endpoints through the local API and never asks
 * for a username: the account list is the source of truth.
 */
export function useGameImport({ accounts = [], onAddGames, games = [] }) {
  const stored = useMemo(initialStatuses, []);
  const [statuses, setStatuses] = useState(stored);
  const [lastSyncAt, setLastSyncAt] = useState(() => Number(readGameSyncState().lastSyncAt) || 0);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const controllerRef = useRef(null);
  const runRef = useRef(0);
  const mountedRef = useRef(true);
  const accountsRef = useRef(accounts);
  const gamesRef = useRef(games);
  const statusesRef = useRef(statuses);
  const onAddGamesRef = useRef(onAddGames);
  accountsRef.current = accounts;
  gamesRef.current = games;
  statusesRef.current = statuses;
  onAddGamesRef.current = onAddGames;

  useEffect(() => {
    mountedRef.current = true;
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort?.();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const activeIds = new Set(accounts.map((account) => account.id));
    setStatuses((current) => {
      const keys = Object.keys(current);
      if (keys.every((id) => activeIds.has(id))) return current;
      const pruned = {};
      for (const id of keys) {
        if (activeIds.has(id)) pruned[id] = current[id];
      }
      return pruned;
    });
  }, [accounts]);

  useEffect(() => {
    persistGameSyncState({ lastSyncAt, accounts: statuses });
  }, [lastSyncAt, statuses]);

  const setStatus = useCallback((id, next) => {
    setStatuses((current) => ({ ...current, [id]: { ...current[id], ...next } }));
  }, []);

  const existingKeys = useCallback(() => {
    const keys = new Set();
    for (const game of gamesRef.current) {
      for (const key of gameIdentityKeys(game)) keys.add(key);
    }
    return keys;
  }, []);

  const fetchAccount = useCallback(async (account, controller, runId) => {
    const provider = account.provider;
    const prevStatus = statusesRef.current[account.id];
    if (!navigator.onLine) {
      setStatus(account.id, { state: 'offline', error: 'You are offline. Reconnect, then retry.', lastSynced: prevStatus?.lastSynced || 0 });
      return;
    }
    const requestConfig = resolveImportRequestConfig();
    setStatus(account.id, {
      state: 'importing', done: 0, total: requestConfig.limit,
      fullAccount: requestConfig.fullAccount,
      found: 0, imported: 0, error: '', lastSynced: prevStatus?.lastSynced || 0
    });
    const known = existingKeys();
    try {
      let payload;
      try {
        payload = await importPublicGames(provider, account.username, requestConfig.limit, {
          signal: controller.signal,
          fullAccount: requestConfig.fullAccount
        });
      } catch (firstError) {
        const retryable = !controller.signal.aborted && (firstError?.status === 502 || firstError?.status === 503 || firstError?.status === 504);
        if (!retryable) throw firstError;
        await new Promise((resolve, reject) => {
          if (controller.signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
          let timer = null;
          const onAbort = () => {
            if (timer !== null) clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          };
          timer = window.setTimeout(() => {
            timer = null;
            controller.signal.removeEventListener('abort', onAbort);
            resolve();
          }, 800);
          controller.signal.addEventListener('abort', onAbort, { once: true });
        });
        payload = await importPublicGames(provider, account.username, requestConfig.limit, {
          signal: controller.signal,
          fullAccount: requestConfig.fullAccount
        });
      }
      if (!mountedRef.current || runRef.current !== runId) return;
      const rawGames = Array.isArray(payload?.games) ? payload.games : [];
      setStatus(account.id, {
        state: 'importing', done: 0, total: rawGames.length,
        found: rawGames.length, imported: 0, error: ''
      });
      const batchStart = Date.now();
      const parsed = [];
      const added = [];
      const parseErrors = [];
      for (let index = 0; index < rawGames.length; index += 1) {
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const raw = rawGames[index] || {};
        try {
          const game = gameFromPgn(raw.pgn, {
            provider,
            externalId: raw.id || raw.url,
            url: raw.url,
            endTime: raw.endTime,
            white: raw.white,
            black: raw.black,
            result: raw.result,
            username: account.username,
            account,
            accountLabel: accountDisplayName(account),
            accountTag: account.tag,
            // Preserve API newest-first order when two games share a timestamp.
            importedAt: batchStart - index
          });
          parsed.push(game);
          const identities = gameIdentityKeys(game);
          const duplicate = [...identities].some((key) => known.has(key));
          if (!duplicate) {
            added.push(game);
            for (const key of identities) known.add(key);
          }
        } catch (error) {
          parseErrors.push({ index, message: error.message || 'Could not read this game.' });
        }
        if (index % 4 === 3) {
          setStatus(account.id, { state: 'importing', done: index + 1, total: rawGames.length, imported: added.length });
          await yieldToBrowser();
        }
      }
      if (parsed.length) {
        if (added.length) gamesRef.current = [...added, ...gamesRef.current];
        onAddGamesRef.current?.(parsed);
      }
      const now = Date.now();
      setLastSyncAt(now);
      const partial = parseErrors.length > 0;
      setStatus(account.id, {
        state: partial ? 'partial' : 'connected',
        done: rawGames.length,
        total: rawGames.length,
        found: rawGames.length,
        imported: added.length,
        lastSynced: now,
        error: partial ? `${parseErrors.length} game${parseErrors.length === 1 ? '' : 's'} could not be read.` : ''
      });
      return { added: added.length, syncedGames: parsed, newestGame: added[0] || parsed[0] || null };
    } catch (error) {
      if (!mountedRef.current || runRef.current !== runId) return { added: 0, syncedGames: [], newestGame: null };
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        setStatus(account.id, { state: 'cancelled', error: 'Import cancelled.', done: statusesRef.current[account.id]?.done || 0 });
        return { added: 0, syncedGames: [], newestGame: null };
      }
      if (isOfflineError(error)) {
        setStatus(account.id, { state: 'offline', error: 'Could not reach the provider. Check your connection and retry.' });
        return { added: 0, syncedGames: [], newestGame: null };
      }
      if (isRateLimited(error)) {
        setStatus(account.id, { state: 'rate-limited', error: 'The provider is rate-limiting requests. Wait a minute, then retry.' });
        return { added: 0, syncedGames: [], newestGame: null };
      }
      setStatus(account.id, { state: 'error', error: readableSyncError(error) });
      return { added: 0, syncedGames: [], newestGame: null };
    }
  }, [existingKeys, setStatus]);

  const run = useCallback(async (targetAccounts, { force = false } = {}) => {
    if (controllerRef.current) return { added: 0, syncedGames: [], newestGame: null };
    const list = (Array.isArray(targetAccounts) ? targetAccounts : accountsRef.current).filter(Boolean);
    if (!list.length) return { added: 0, syncedGames: [], newestGame: null };
    const controller = new AbortController();
    controllerRef.current = controller;
    const runId = runRef.current + 1;
    runRef.current = runId;
    setSyncing(true);
    let totalAdded = 0;
    let newestGame = null;
    const syncedGames = [];
    try {
      for (const account of list) {
        if (controller.signal.aborted) break;
        const status = statusesRef.current[account.id];
        if (!force && status?.lastSynced && Date.now() - status.lastSynced < AUTO_REFRESH_MS && status.state === 'connected') {
          setStatus(account.id, { state: 'connected' });
          continue;
        }
        const res = await fetchAccount(account, controller, runId);
        if (res?.added) totalAdded += res.added;
        if (Array.isArray(res?.syncedGames) && res.syncedGames.length) syncedGames.push(...res.syncedGames);
        if (res?.newestGame && (!newestGame || Number(res.newestGame.playedAt || 0) > Number(newestGame.playedAt || 0))) {
          newestGame = res.newestGame;
        }
      }
      syncedGames.sort((left, right) =>
        (Number(right.playedAt || 0) - Number(left.playedAt || 0))
        || (Number(right.importedAt || 0) - Number(left.importedAt || 0))
      );
      if (mountedRef.current && runRef.current === runId) {
        setLastSyncAt((current) => current || Date.now());
      }
      return { added: totalAdded, syncedGames, newestGame };
    } finally {
      if (runRef.current === runId) {
        controllerRef.current = null;
        if (mountedRef.current) setSyncing(false);
      }
    }
  }, [fetchAccount, setStatus]);

  const syncAll = useCallback((options) => run(accountsRef.current, options), [run]);
  const retry = useCallback((account) => run([account], { force: true }), [run]);

  const cancel = useCallback(() => {
    controllerRef.current?.abort?.();
    controllerRef.current = null;
    setSyncing(false);
    setStatuses((current) => {
      const next = { ...current };
      for (const [id, status] of Object.entries(next)) {
        if (status?.state === 'importing') next[id] = { ...status, state: 'cancelled', error: 'Import cancelled.' };
      }
      return next;
    });
  }, []);

  const overallState = (() => {
    if (syncing) return 'syncing';
    if (!online) return 'offline';
    const activeIds = new Set(accounts.map((account) => account.id));
    const values = Object.entries(statuses)
      .filter(([id]) => activeIds.size === 0 || activeIds.has(id))
      .map(([, status]) => status);
    if (values.some((status) => status?.state === 'rate-limited')) return 'rate-limited';
    if (values.some((status) => ['partial', 'error', 'cancelled', 'offline'].includes(status?.state))) return 'partial';
    if (values.some((status) => status?.state === 'connected')) return 'connected';
    return lastSyncAt ? 'connected' : 'idle';
  })();

  return {
    statuses,
    syncing,
    online,
    lastSyncAt,
    overallState,
    syncAll,
    retry,
    cancel,
    importing: Object.values(statuses).some((status) => status?.state === 'importing')
  };
}
