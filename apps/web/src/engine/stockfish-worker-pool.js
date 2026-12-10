import {
  finalizeUciSearch,
  formatEvalScore,
  parseUciInfoLine,
  terminalPositionEvaluation
} from './client-engine-logic.js';

export const ENGINE_MODE_KEY = 'openchesscoach.engineMode';
export const ENGINE_MODE_EVENT = 'occ:engine-mode';
const STOCKFISH_WORKER_URL = '/stockfish/stockfish-19-lite-single.js';
const WORKER_INIT_TIMEOUT_MS = 18_000;
const WORKER_SEARCH_TIMEOUT_MS = 90_000;
const STOCKFISH_HASH_MB = 16;
const MAX_WORKER_QUEUE = 128;
const BACKGROUND_IDLE_MS = 20_000;
export const ON_UPDATE_THROTTLE_MS = 120;
export const MAX_SEARCHES_BEFORE_RECYCLE = 150;
export const IDLE_INTERACTIVE_MS = 45_000;
export const IDLE_REVIEW_MS = 8_000;

export function computeSafeReviewConcurrency({
  hardwareConcurrency = 4,
  deviceMemory = 4,
  isMobile = false
} = {}) {
  if (isMobile) return 1;
  const cores = Number(hardwareConcurrency) || 4;
  const mem = Number(deviceMemory);
  // Each Stockfish 19 NNUE WASM worker allocates ~150-220 MB of linear memory.
  // Keep review to 1 worker on <=4-core or <=4GB devices and cap at 2 on high-RAM desktops.
  if (Number.isFinite(mem) && mem > 0 && mem <= 4) return 1;
  if (cores >= 6 && (!Number.isFinite(mem) || mem >= 8)) return 2;
  return 1;
}

export function readEngineMode() {
  try {
    const saved = globalThis.localStorage?.getItem(ENGINE_MODE_KEY);
    return saved === 'server' ? 'server' : 'client';
  } catch (_error) {
    return 'client';
  }
}

export function saveEngineMode(mode) {
  const normalized = mode === 'server' ? 'server' : 'client';
  try {
    globalThis.localStorage?.setItem(ENGINE_MODE_KEY, normalized);
  } catch (_error) {
    // Ignore storage failures in private browsing.
  }
  if (typeof globalThis.window?.dispatchEvent === 'function') {
    globalThis.window.dispatchEvent(new CustomEvent(ENGINE_MODE_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function canUseClientWorkerEngine() {
  if (readEngineMode() === 'server') return false;
  return (
    typeof globalThis.Worker === 'function'
    && typeof globalThis.WebAssembly === 'object'
    && typeof globalThis.window === 'object'
  );
}

export class StockfishWebWorker {
  constructor(name = 'interactive', {
    idleTimeoutMs = IDLE_INTERACTIVE_MS,
    createWorker = null,
    onUpdateThrottleMs = ON_UPDATE_THROTTLE_MS,
    maxSearchesBeforeRecycle = MAX_SEARCHES_BEFORE_RECYCLE
  } = {}) {
    this.name = name;
    this.idleTimeoutMs = idleTimeoutMs;
    this.createWorker = createWorker;
    this.onUpdateThrottleMs = Number.isFinite(Number(onUpdateThrottleMs)) ? Math.max(0, Number(onUpdateThrottleMs)) : ON_UPDATE_THROTTLE_MS;
    this.maxSearchesBeforeRecycle = Number.isFinite(Number(maxSearchesBeforeRecycle)) && Number(maxSearchesBeforeRecycle) > 0
      ? Math.floor(Number(maxSearchesBeforeRecycle))
      : MAX_SEARCHES_BEFORE_RECYCLE;
    this.worker = null;
    this.ready = false;
    this.initPromise = null;
    this.engineName = 'Stockfish 19 WASM (WebWorker)';
    this.currentMultiPv = 1;
    this.queue = [];
    this.active = null;
    this.sequence = 0;
    this.completedSearches = 0;
    this.idleTimer = null;
  }

  clearIdleTimer() {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  scheduleIdleTerminate() {
    this.clearIdleTimer();
    if (!this.worker || this.active || this.queue.length > 0) return;
    if (!Number.isFinite(this.idleTimeoutMs) || this.idleTimeoutMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.active && this.queue.length === 0 && this.worker) {
        this.terminateIdle();
      }
    }, this.idleTimeoutMs);
  }

  terminateIdle() {
    this.clearIdleTimer();
    if (this.active || this.queue.length > 0) return false;
    if (this.worker) {
      const worker = this.worker;
      this.worker = null;
      try { worker.onmessage = null; worker.onerror = null; } catch (_error) { /* noop */ }
      try { worker.terminate(); } catch (_error) { /* noop */ }
    }
    this.ready = false;
    this.initPromise = null;
    this.currentMultiPv = 1;
    this.completedSearches = 0;
    return true;
  }

  async ensureReady() {
    this.clearIdleTimer();
    if (this.worker && this.ready) return true;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve, reject) => {
      let worker;
      try {
        worker = typeof this.createWorker === 'function'
          ? this.createWorker(STOCKFISH_WORKER_URL)
          : new Worker(STOCKFISH_WORKER_URL);
      } catch (error) {
        this.initPromise = null;
        reject(makeWorkerUnavailableError(error?.message || 'Stockfish WebWorker could not start.', error));
        return;
      }

      this.worker = worker;
      this.ready = false;
      this.currentMultiPv = 1;
      let phase = 'uci';
      const timer = setTimeout(() => {
        const bootTimeout = makeWorkerUnavailableError('Stockfish WebWorker initialization timed out.');
        this.failAll(bootTimeout);
        reject(bootTimeout);
      }, WORKER_INIT_TIMEOUT_MS);

      const handleLine = (raw) => {
        if (this.worker !== worker) return;
        const text = typeof raw === 'string' ? raw : String(raw || '');
        const lines = text.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (trimmed.startsWith('id name ')) {
            this.engineName = `${trimmed.slice(8).trim()} (WebWorker)`;
            continue;
          }
          if (phase === 'uci' && trimmed === 'uciok') {
            phase = 'ready';
            worker.postMessage(`setoption name Hash value ${STOCKFISH_HASH_MB}`);
            worker.postMessage('setoption name MultiPV value 1');
            worker.postMessage('isready');
            continue;
          }
          if (phase === 'ready' && trimmed === 'readyok') {
            clearTimeout(timer);
            phase = 'idle';
            this.ready = true;
            this.initPromise = null;
            resolve(true);
            this.pump();
            continue;
          }
          this.handleSearchLine(trimmed);
        }
      };

      worker.onmessage = (event) => handleLine(event.data);
      worker.onerror = (event) => {
        clearTimeout(timer);
        const message = event?.message || 'Stockfish WebWorker encountered an error.';
        const err = phase !== 'idle' ? makeWorkerUnavailableError(message) : new Error(message);
        this.failAll(err);
        if (phase !== 'idle') reject(err);
      };

      worker.postMessage('uci');
    });

    return this.initPromise;
  }

  handleSearchLine(line) {
    const active = this.active;
    if (!active) return;

    if (active.phase === 'syncing') {
      if (line === 'readyok') {
        active.phase = 'searching';
        if (active.cancelled) {
          this.finishActiveAborted();
          return;
        }
        this.worker.postMessage(`position fen ${active.fen}`);
        this.worker.postMessage(`go depth ${active.depth}`);
      }
      return;
    }

    const parsed = parseUciInfoLine(line);
    if (parsed) {
      active.hasEval = true;
      const previous = active.linesByPv.get(parsed.multipv);
      if (!previous || parsed.depth >= previous.depth) {
        active.linesByPv.set(parsed.multipv, {
          sideCp: parsed.sideCp,
          mate: parsed.mate,
          depth: parsed.depth,
          bestMoveUci: parsed.bestMoveUci,
          pv: parsed.pv
        });
      }
      if (parsed.multipv === 1) {
        active.sideCp = parsed.sideCp;
        active.mate = parsed.mate;
        active.reachedDepth = parsed.depth;
      }
      if (!active.cancelled && typeof active.onUpdate === 'function' && active.linesByPv.size > 0) {
        const now = Date.now();
        const reachedTarget = parsed.depth >= active.depth && active.linesByPv.size >= active.multiPv;
        if (this.onUpdateThrottleMs <= 0 || reachedTarget || now - (active.lastUpdateAt || 0) >= this.onUpdateThrottleMs) {
          active.lastUpdateAt = now;
          const alternatives = [...active.linesByPv.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([rank, entry]) => {
              const lineWhiteCp = active.turn === 'w' ? entry.sideCp : -entry.sideCp;
              const lineMateWhite = entry.mate === undefined ? undefined : active.turn === 'w' ? entry.mate : -entry.mate;
              return {
                rank,
                rawCp: lineWhiteCp,
                ...(lineMateWhite !== undefined ? { mate: lineMateWhite } : {}),
                bestMoveUci: entry.bestMoveUci,
                pv: entry.pv,
                depth: entry.depth
              };
            });
          const topLine = alternatives[0];
          if (topLine) {
            active.onUpdate({
              rawCp: topLine.rawCp,
              ...(topLine.mate !== undefined ? { mate: topLine.mate } : {}),
              score: formatEvalScore(topLine.rawCp, topLine.mate, 1),
              bestMove: topLine.bestMoveUci,
              bestMoveUci: topLine.bestMoveUci,
              pv: topLine.pv,
              alternatives,
              depth: active.reachedDepth || parsed.depth,
              requestedDepth: active.depth,
              engineName: this.engineName,
              runtime: 'browser-worker'
            });
          }
        }
      }
      return;
    }

    if (line.startsWith('bestmove')) {
      const bestMoveUci = line.split(/\s+/)[1] || '';
      const completed = this.active;
      this.active = null;
      this.completedSearches += 1;
      this.cleanupTask(completed, { clearLines: false });

      if (completed.cancelled) {
        completed.linesByPv?.clear();
        completed.reject(makeAbortError());
        this.pump();
        return;
      }

      if (!completed.hasEval && (!bestMoveUci || bestMoveUci === '(none)')) {
        completed.linesByPv?.clear();
        completed.reject(new Error('Stockfish WebWorker returned no evaluation.'));
        this.pump();
        return;
      }

      const result = finalizeUciSearch({
        fen: completed.fen,
        bestMoveUci,
        linesByPv: completed.linesByPv,
        fallbackSideCp: completed.sideCp,
        fallbackMate: completed.mate,
        reachedDepth: completed.reachedDepth,
        requestedDepth: completed.depth,
        engineName: this.engineName
      });
      completed.linesByPv?.clear();
      completed.resolve(result);
      this.pump();
    }
  }

  finishActiveAborted() {
    const active = this.active;
    if (!active) return;
    this.active = null;
    this.cleanupTask(active);
    active.reject(makeAbortError());
    this.pump();
  }

  cleanupTask(task, { clearLines = true } = {}) {
    if (!task) return;
    if (task.timer) {
      clearTimeout(task.timer);
      task.timer = null;
    }
    if (task.signal && task.abortHandler) {
      task.signal.removeEventListener('abort', task.abortHandler);
      task.abortHandler = null;
    }
    task.onUpdate = null;
    if (clearLines) task.linesByPv?.clear();
  }

  pump() {
    if (!this.ready || !this.worker || this.active) return;
    if (!this.queue.length) {
      // Periodically recycle long-lived WASM workers when idle so Emscripten's
      // grow-only linear memory returns to OS baseline.
      if (this.completedSearches >= this.maxSearchesBeforeRecycle) {
        this.terminateIdle();
        return;
      }
      this.scheduleIdleTerminate();
      return;
    }
    this.clearIdleTimer();
    const next = this.queue.shift();
    if (next.cancelled || next.signal?.aborted) {
      this.cleanupTask(next);
      next.reject(makeAbortError());
      this.pump();
      return;
    }

    this.active = next;
    next.phase = 'syncing';
    next.timer = setTimeout(() => {
      if (this.active !== next) return;
      this.failAll(new Error(`Stockfish WebWorker search timed out at depth ${next.depth}.`));
    }, WORKER_SEARCH_TIMEOUT_MS);

    if (this.currentMultiPv !== next.multiPv) {
      this.currentMultiPv = next.multiPv;
      this.worker.postMessage(`setoption name MultiPV value ${next.multiPv}`);
    }
    this.worker.postMessage('isready');
  }

  analyze(fen, depth = 14, onUpdate = undefined, signal = undefined, multiPv = 1) {
    if (typeof fen !== 'string' || !fen.trim() || /[\r\n]/.test(fen)) {
      return Promise.reject(new Error('Invalid FEN'));
    }
    const terminal = terminalPositionEvaluation(fen, depth);
    if (terminal) {
      onUpdate?.(terminal);
      return Promise.resolve(terminal);
    }
    if (signal?.aborted) return Promise.reject(makeAbortError());
    if (this.queue.length >= MAX_WORKER_QUEUE) {
      return Promise.reject(new Error('Stockfish WebWorker queue is full.'));
    }

    this.clearIdleTimer();
    return this.ensureReady().then(() => new Promise((resolve, reject) => {
      if (signal?.aborted) {
        this.scheduleIdleTerminate();
        reject(makeAbortError());
        return;
      }
      if (this.queue.length >= MAX_WORKER_QUEUE) {
        reject(new Error('Stockfish WebWorker queue is full.'));
        return;
      }
      const clampedDepth = Math.max(1, Math.min(26, Number(depth) || 14));
      const clampedMultiPv = Math.max(1, Math.min(3, Number(multiPv) || 1));
      const task = {
        id: ++this.sequence,
        fen: fen.trim(),
        turn: fen.trim().split(/\s+/)[1] === 'b' ? 'b' : 'w',
        depth: clampedDepth,
        multiPv: clampedMultiPv,
        onUpdate,
        signal,
        resolve,
        reject,
        cancelled: false,
        phase: 'queued',
        hasEval: false,
        sideCp: 0,
        mate: undefined,
        reachedDepth: 0,
        lastUpdateAt: 0,
        linesByPv: new Map(),
        timer: null,
        abortHandler: null
      };

      if (signal) {
        task.abortHandler = () => {
          task.cancelled = true;
          task.onUpdate = null;
          if (this.active === task) {
            if (task.phase === 'searching' && this.worker) {
              this.worker.postMessage('stop');
            }
            return;
          }
          const idx = this.queue.indexOf(task);
          if (idx !== -1) {
            this.queue.splice(idx, 1);
            this.cleanupTask(task);
            reject(makeAbortError());
            this.scheduleIdleTerminate();
          }
        };
        signal.addEventListener('abort', task.abortHandler, { once: true });
      }

      this.queue.push(task);
      this.pump();
    }));
  }

  failAll(error) {
    this.clearIdleTimer();
    if (this.worker) {
      const worker = this.worker;
      this.worker = null;
      try { worker.onmessage = null; worker.onerror = null; } catch (_error) { /* noop */ }
      try { worker.terminate(); } catch (_error) { /* noop */ }
    }
    this.ready = false;
    this.initPromise = null;
    this.currentMultiPv = 1;
    this.completedSearches = 0;
    if (this.active) {
      const active = this.active;
      this.active = null;
      this.cleanupTask(active);
      active.reject(error);
    }
    for (const task of this.queue.splice(0)) {
      this.cleanupTask(task);
      task.reject(error);
    }
  }

  terminate() {
    this.failAll(makeAbortError());
  }
}

function makeAbortError() {
  const error = new Error('Analysis cancelled');
  error.name = 'AbortError';
  return error;
}

export const WORKER_UNAVAILABLE_CODE = 'WORKER_UNAVAILABLE';

function makeWorkerUnavailableError(message, cause) {
  const error = new Error(message, cause ? { cause } : undefined);
  error.code = WORKER_UNAVAILABLE_CODE;
  return error;
}

export function isWorkerUnavailableError(error) {
  return Boolean(error && error.code === WORKER_UNAVAILABLE_CODE);
}

export class ClientEnginePool {
  constructor(options = {}) {
    this.createWorker = typeof options.createWorker === 'function' ? options.createWorker : null;
    this.idleInteractiveMs = Number.isFinite(Number(options.idleInteractiveMs)) ? Number(options.idleInteractiveMs) : IDLE_INTERACTIVE_MS;
    this.idleReviewMs = Number.isFinite(Number(options.idleReviewMs)) ? Number(options.idleReviewMs) : IDLE_REVIEW_MS;
    this.isSupported = typeof options.isSupported === 'function' ? options.isSupported : () => canUseClientWorkerEngine();
    this.interactiveWorker = null;
    this.reviewWorkers = [];
    this.reviewCursor = 0;
  }

  getInteractiveWorker() {
    // Reclaim idle review workers when switching back to interactive analysis so
    // ~200 MB review WASM heaps do not stay resident alongside the interactive worker.
    for (const reviewWorker of this.reviewWorkers) {
      if (reviewWorker && !reviewWorker.active && !reviewWorker.queue.length) {
        reviewWorker.terminateIdle();
      }
    }
    if (!this.interactiveWorker) {
      this.interactiveWorker = new StockfishWebWorker('interactive', {
        createWorker: this.createWorker,
        idleTimeoutMs: this.idleInteractiveMs
      });
    }
    return this.interactiveWorker;
  }

  reviewConcurrency() {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const isMobile = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 768px)').matches
      : false;
    return computeSafeReviewConcurrency({
      hardwareConcurrency: nav.hardwareConcurrency,
      deviceMemory: nav.deviceMemory,
      isMobile
    });
  }

  getReviewWorker() {
    const desired = this.reviewConcurrency();
    // When safe concurrency is 1, share the single interactive worker instead of
    // keeping a second ~200 MB Stockfish WASM instance resident in RAM.
    if (desired <= 1) {
      return this.getInteractiveWorker();
    }
    // Reclaim idle interactive worker when scaling up to 2 dedicated review workers
    // so peak resident WASM workers never exceeds 2.
    if (this.interactiveWorker && !this.interactiveWorker.active && !this.interactiveWorker.queue.length) {
      this.interactiveWorker.terminateIdle();
    }
    while (this.reviewWorkers.length < desired) {
      this.reviewWorkers.push(new StockfishWebWorker(`review-${this.reviewWorkers.length + 1}`, {
        createWorker: this.createWorker,
        idleTimeoutMs: this.idleReviewMs
      }));
    }
    // Pick the least loaded worker to keep multi-ply review balanced.
    let best = this.reviewWorkers[0];
    let bestLoad = (best.active ? 1 : 0) + best.queue.length;
    for (let i = 1; i < this.reviewWorkers.length; i += 1) {
      const candidate = this.reviewWorkers[i];
      const load = (candidate.active ? 1 : 0) + candidate.queue.length;
      if (load < bestLoad) {
        best = candidate;
        bestLoad = load;
      }
    }
    return best;
  }

  analyze(fen, depth = 14, onUpdate = undefined, signal = undefined, multiPv = 1, lane = 'interactive') {
    const worker = lane === 'review' ? this.getReviewWorker() : this.getInteractiveWorker();
    return worker.analyze(fen, depth, onUpdate, signal, multiPv);
  }

  activeWorkers() {
    return [
      ...(this.interactiveWorker?.worker ? [this.interactiveWorker] : []),
      ...this.reviewWorkers.filter((item) => Boolean(item.worker))
    ];
  }

  // Report browser-worker capability lazily without spawning a ~200 MB Stockfish
  // WASM worker just for periodic health checks.
  async health() {
    if (!this.isSupported()) {
      throw makeWorkerUnavailableError('Browser WebWorker Stockfish is disabled or unsupported.');
    }
    const allWorkers = this.activeWorkers();
    const readyWorkers = allWorkers.filter((item) => item.ready).length;
    const busyWorkers = allWorkers.filter((item) => Boolean(item.active)).length;
    const queueLength = allWorkers.reduce((sum, item) => sum + item.queue.length, 0);
    const engineName = allWorkers[0]?.engineName || 'Stockfish 19 WASM (WebWorker)';
    return {
      ok: true,
      service: 'openchesscoach-client-worker',
      engine: {
        available: true,
        lazyStart: allWorkers.length === 0,
        runtime: 'browser-worker',
        name: engineName,
        binaryExists: true,
        workers: allWorkers.length,
        readyWorkers,
        busyWorkers,
        queueLength
      }
    };
  }

  reclaimIdle() {
    let reclaimed = 0;
    if (this.interactiveWorker?.terminateIdle()) reclaimed += 1;
    for (const worker of this.reviewWorkers) {
      if (worker?.terminateIdle()) reclaimed += 1;
    }
    return reclaimed;
  }

  terminateAll() {
    this.interactiveWorker?.terminate();
    this.interactiveWorker = null;
    for (const worker of this.reviewWorkers.splice(0)) worker.terminate();
  }
}

export const clientEnginePool = new ClientEnginePool();

if (typeof globalThis.window?.addEventListener === 'function') {
  let backgroundReclaimTimer = null;
  const clearBackgroundTimer = () => {
    if (backgroundReclaimTimer !== null) {
      clearTimeout(backgroundReclaimTimer);
      backgroundReclaimTimer = null;
    }
  };
  globalThis.window.addEventListener('pagehide', () => {
    clearBackgroundTimer();
    clientEnginePool.terminateAll();
  });
  if (typeof globalThis.document?.addEventListener === 'function') {
    globalThis.document.addEventListener('visibilitychange', () => {
      clearBackgroundTimer();
      if (globalThis.document.visibilityState === 'hidden') {
        backgroundReclaimTimer = setTimeout(() => {
          backgroundReclaimTimer = null;
          if (globalThis.document?.visibilityState === 'hidden') {
            clientEnginePool.reclaimIdle();
          }
        }, BACKGROUND_IDLE_MS);
      }
    });
  }
}

export async function fetchLichessExplorerDirect(_fen, _eloBand = 1500, _signal = undefined) {
  // Lichess Explorer now returns HTTP 401 for unauthenticated browser requests;
  // use the built-in client-side Maia Elo cognitive model directly so comparison
  // runs instantaneously off-network with zero console errors.
  return [];
}
