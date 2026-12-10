const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { writeEngineEvent } = require('./engine-log');

// Typed engine failures. Routes can map `code` to an HTTP status instead of
// matching message text, while the messages themselves stay unchanged.
const ENGINE_ERROR_CODES = Object.freeze({
  ENGINE_TIMEOUT: 'ENGINE_TIMEOUT',
  ENGINE_UNAVAILABLE: 'ENGINE_UNAVAILABLE',
  ENGINE_NO_EVAL: 'ENGINE_NO_EVAL',
  ABORTED: 'ABORTED',
  INVALID_FEN: 'INVALID_FEN'
});

class EngineError extends Error {
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'EngineError';
    this.code = code;
  }
}

function engineError(code, message, cause) {
  return cause ? new EngineError(code, message, { cause }) : new EngineError(code, message);
}

function readIntegerSetting(name, fallback, minimum, maximum) {
  const configured = Number(process.env[name] || fallback);
  return Number.isInteger(configured) ? Math.max(minimum, Math.min(maximum, configured)) : fallback;
}

const ENGINE_SETTINGS = Object.freeze({ threads: 1, hashMb: readIntegerSetting('STOCKFISH_HASH_MB', 256, 16, 512), clearHashPerPosition: true });
const START_TIMEOUT_MS = 10_000;
const PROBE_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const PROBE_TIMEOUT_MS = 5_000;
// Health probes are deliberately infrequent: a probe starts a real search and
// should not compete with review work. Consumers may still request a fresh
// status immediately after a visible failure.
const PROBE_INTERVAL_MS = 60_000;
const RESTART_BASE_MS = 500;
const RESTART_MAX_MS = 30_000;
const MAX_STDOUT_BUFFER_BYTES = 256 * 1024;
const MAX_ENGINE_QUEUE_LENGTH = 200;
const FORCE_KILL_DELAY_MS = 1_500;
const ON_UPDATE_THROTTLE_MS = 100;

function errorWithCode(message, code, extra = {}) {
  const mapped = {
    ENGINE_INIT_TIMEOUT: ENGINE_ERROR_CODES.ENGINE_TIMEOUT,
    ENGINE_ANALYSIS_TIMEOUT: ENGINE_ERROR_CODES.ENGINE_TIMEOUT,
    ENGINE_EXITED: ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE,
    ENGINE_NOT_RUNNING: ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE,
    ENGINE_PROBE_UNAVAILABLE: ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE,
    ENGINE_START_TIMEOUT: ENGINE_ERROR_CODES.ENGINE_TIMEOUT
  }[code] || code;
  const error = engineError(mapped, message, extra.cause);
  const { cause: _cause, ...rest } = extra;
  Object.assign(error, rest);
  return error;
}

class UciWorker {
  constructor(binary, options = {}) {
    this.binary = binary;
    this.spawnProcess = options.spawnProcess || spawn;
    this.maxHashMb = Number.isInteger(options.maxHashMb) && options.maxHashMb >= 16 ? options.maxHashMb : null;
    this.maxBufferBytes = Number.isInteger(options.maxBufferBytes) && options.maxBufferBytes > 0
      ? options.maxBufferBytes
      : MAX_STDOUT_BUFFER_BYTES;
    this.onUpdateThrottleMs = Number.isFinite(Number(options.onUpdateThrottleMs))
      ? Math.max(0, Number(options.onUpdateThrottleMs))
      : ON_UPDATE_THROTTLE_MS;
    this.queue = [];
    this.active = null;
    this.process = null;
    this.buffer = '';
    this.engineReady = false;
    this.initializationPhase = null;
    this.initializationTimeout = null;
    this.engineName = null;
    this.requestSequence = 0;
    this.stderrTail = '';
    this.onFatal = null;
    this.onExit = null;
    this.fatalNotified = false;
    this.startedAt = null;
    this.lastUciCommand = '';
    this.exitLogged = false;
  }

  clearAbortHandler(item) {
    if (item?.signal && item.abortHandler) item.signal.removeEventListener('abort', item.abortHandler);
  }

  isReady() {
    return Boolean(this.engineReady && this.process && !this.process.killed && this.process.exitCode == null);
  }

  isNodeScriptBinary() {
    return /\.(?:c|m)?js$/i.test(String(this.binary || ''));
  }

  effectiveHashMb() {
    const base = this.isNodeScriptBinary() ? Math.min(ENGINE_SETTINGS.hashMb, 32) : ENGINE_SETTINGS.hashMb;
    if (this.maxHashMb !== null && !process.env.STOCKFISH_HASH_MB) {
      return Math.min(base, this.maxHashMb);
    }
    return base;
  }

  ensureProcess() {
    if (this.process && !this.process.killed && this.process.exitCode == null) return true;
    let child;
    try {
      child = this.isNodeScriptBinary() && this.spawnProcess === spawn
        ? this.spawnProcess(process.execPath, [this.binary])
        : this.spawnProcess(this.binary);
    } catch (error) {
      this.fail(error);
      return false;
    }
    this.process = child;
    this.buffer = '';
    this.engineReady = false;
    this.startedAt = Date.now();
    this.lastUciCommand = 'uci';
    this.exitLogged = false;
    this.initializationPhase = 'uci';
    this.stderrTail = '';
    this.fatalNotified = false;
    this.initializationTimeout = setTimeout(() => {
      if (this.process === child) this.fail(errorWithCode(`Engine initialization timed out after 10 seconds. Binary: ${this.binary}`, 'ENGINE_INIT_TIMEOUT'));
    }, START_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      if (this.process === child) this.consume(chunk.toString());
    });
    // A dead engine's stdin raises async EPIPE/'error' events; without a listener
    // they surface as uncaught exceptions and take down the API process.
    child.stdin.on('error', (error) => {
      if (this.process === child) this.fail(error);
    });
    // Drain stderr so a noisy engine can never block on a full OS pipe. Keep
    // only the tail for diagnostics; Stockfish can be chatty on startup.
    child.stderr.on('data', (chunk) => {
      this.stderrTail = `${this.stderrTail}${chunk.toString()}`.slice(-2000);
    });
    child.stderr.on('error', () => {});
    child.on('error', (error) => {
      if (this.process === child) this.fail(error);
    });
    child.on('exit', (code, signal) => {
      if (!this.exitLogged) {
        this.exitLogged = true;
        const stderrLines = this.stderrTail.split(/\r?\n/).filter((line) => line.trim()).slice(-20).join('\n');
        writeEngineEvent({
          event: 'engine-exit',
          code: Number.isInteger(code) ? code : null,
          signal: signal || null,
          uptimeMs: this.startedAt ? Math.max(0, Date.now() - this.startedAt) : null,
          lastUciCommand: this.lastUciCommand || null,
          stderr: stderrLines.slice(-4000)
        });
      }
      const codeLabel = Number.isInteger(code) ? `code ${code}` : 'code unknown';
      const signalLabel = signal ? `, signal ${signal}` : '';
      const exitError = errorWithCode(`Engine exited (${codeLabel}${signalLabel})`, 'ENGINE_EXITED');
      if (this.process === child) this.fail(exitError);
      // The exit event is the canonical diagnostic even when a stdin EPIPE
      // reached the failure path first. Keep health.lastError truthful.
      this.onExit?.(exitError);
    });
    this.write('uci\n');
    return true;
  }

  write(command) {
    if (!this.process || this.process.killed || this.process.exitCode != null) {
      this.fail(errorWithCode(`Engine is not running. Binary: ${this.binary}`, 'ENGINE_NOT_RUNNING'));
      return false;
    }
    try {
      const lines = String(command).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      if (lines.length) {
        const last = lines[lines.length - 1];
        this.lastUciCommand = /^position\b/i.test(last) ? 'position [redacted]' : last.slice(0, 200);
      }
      this.process.stdin.write(command);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  consume(chunk) {
    const incoming = String(chunk || '');
    if (this.buffer.length + incoming.length > this.maxBufferBytes) {
      this.buffer = `${this.buffer}${incoming}`.slice(-this.maxBufferBytes);
    } else {
      this.buffer += incoming;
    }
    const lines = this.buffer.split(/\r?\n/);
    const tail = lines.pop() || '';
    this.buffer = tail.length > this.maxBufferBytes ? tail.slice(-this.maxBufferBytes) : tail;
    for (const line of lines.map((item) => item.trim())) {
      if (line.startsWith('id name ')) this.engineName = line.slice('id name '.length);
      if (line === 'uciok' && this.initializationPhase === 'uci') {
        this.initializationPhase = 'options';
        this.write(`setoption name Threads value ${ENGINE_SETTINGS.threads}\nsetoption name Hash value ${this.effectiveHashMb()}\nisready\n`);
        continue;
      }
      if (line === 'readyok') {
        if (this.initializationPhase === 'options') {
          clearTimeout(this.initializationTimeout);
          this.initializationTimeout = null;
          this.initializationPhase = null;
          this.engineReady = true;
          this.runNext();
        } else if (this.active?.phase === 'clearing-hash') {
          if (this.active.cancelled) {
            const active = this.active;
            this.active = null;
            clearTimeout(active.timeout);
            if (active.startTimer) clearTimeout(active.startTimer);
            this.clearAbortHandler(active);
            active.reject(engineError(ENGINE_ERROR_CODES.ABORTED, 'Analysis cancelled'));
            this.runNext();
          } else {
            this.active.phase = 'searching';
            this.write(`position fen ${this.active.fen}\ngo depth ${this.active.depth}\n`);
          }
        }
        continue;
      }
      if (!this.active || this.active.phase !== 'searching') continue;
      const cp = line.match(/score cp (-?\d+)/);
      const mate = line.match(/score mate (-?\d+)/);
      const depth = line.match(/depth (\d+)/);
      const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
      const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/);
      const pvMoves = pvMatch ? pvMatch[1].trim().split(/\s+/) : null;
      const pv = pvMoves ? [pvMatch[0], pvMoves[0]] : null;
      // A checkmated position has no PV: Stockfish reports only
      // `info depth 0 score mate 0` before `bestmove (none)`. The side to move
      // is the mated side, so record a mate-0 evaluation for it.
      if (line.startsWith('info ') && depth && mate && !pv && Number(mate[1]) === 0) {
        this.active.hasEval = true;
        this.active.sideCp = -10000;
        this.active.mate = 0;
        this.active.reachedDepth = Number(depth[1]);
        this.active.linesByPv ||= new Map();
        this.active.linesByPv.set(multipv, { sideCp: -10000, mate: 0, depth: Number(depth[1]), bestMoveUci: null, pv: [] });
        continue;
      }
      if (line.startsWith('info ') && depth && (cp || mate)) this.active.hasEval = true;
      if (line.startsWith('info ') && depth && cp && !pv) {
        this.active.sideCp = Number(cp[1]);
        this.active.reachedDepth = Number(depth[1]);
        continue;
      }
      if (line.startsWith('info ') && depth && (cp || mate) && pv) {
        const active = this.active;
        const mateIn = mate ? Number(mate[1]) : undefined;
        const sideCp = cp
          ? Number(cp[1])
          : mateIn === 0
            ? -10000
            : mateIn > 0
              ? Math.max(100, 10000 - mateIn * 100)
              : -Math.max(100, 10000 - Math.abs(mateIn) * 100);
        active.linesByPv ||= new Map();
        const previous = active.linesByPv.get(multipv);
        if (!previous || Number(depth[1]) >= previous.depth) {
          active.linesByPv.set(multipv, {
            sideCp,
            mate: mateIn,
            depth: Number(depth[1]),
            bestMoveUci: pv[1],
            pv: pvMoves.slice(0, 8)
          });
        }
        if (multipv === 1) {
          active.sideCp = sideCp;
          active.mate = mateIn;
          active.reachedDepth = Number(depth[1]);
          if (!active.cancelled && typeof active.onUpdate === 'function') {
            const now = Date.now();
            const shouldThrottle = this.onUpdateThrottleMs > 0 && Number.isFinite(active.depth);
            if (!shouldThrottle || active.reachedDepth >= active.depth || now - (active.lastUpdateAt || 0) >= this.onUpdateThrottleMs) {
              active.lastUpdateAt = now;
              const whiteCp = active.turn === 'w' ? sideCp : -sideCp;
              const mateWhite = mateIn === undefined ? undefined : active.turn === 'w' ? mateIn : -mateIn;
              active.onUpdate({
                rawCp: whiteCp,
                score: mateWhite === undefined ? `${whiteCp >= 0 ? '+' : ''}${(whiteCp / 100).toFixed(1)}` : `#M${mateWhite}`,
                bestMove: pv[1],
                bestMoveUci: pv[1],
                pv: pvMoves.slice(0, 8),
                depth: active.reachedDepth,
                engineName: this.engineName || path.basename(this.binary),
                settings: ENGINE_SETTINGS
              });
            }
          }
        }
      }
      if (line.startsWith('bestmove')) {
        const bestMoveUci = line.split(/\s+/)[1] || '';
        const active = this.active;
        this.active = null;
        clearTimeout(active.timeout);
        if (active.startTimer) clearTimeout(active.startTimer);
        this.clearAbortHandler(active);
        if (active.cancelled) {
          active.reject(engineError(ENGINE_ERROR_CODES.ABORTED, 'Analysis cancelled'));
          this.runNext();
          continue;
        }
        if (!active.hasEval) {
          active.reject(engineError(ENGINE_ERROR_CODES.ENGINE_NO_EVAL, 'Engine returned no evaluation'));
          this.runNext();
          continue;
        }
        const topLine = active.linesByPv?.get(1) || { sideCp: active.sideCp, mate: active.mate, depth: active.reachedDepth, pv: [] };
        const sideCp = topLine.sideCp;
        const mate = topLine?.mate ?? active.mate;
        const whiteCp = active.turn === 'w' ? sideCp : -sideCp;
        const mateWhite = mate === undefined ? undefined : active.turn === 'w' ? mate : -mate;
        const targetDepth = Number.isFinite(topLine.depth) ? topLine.depth : (active.reachedDepth || active.depth);
        const rawEntries = [...(active.linesByPv || new Map()).entries()].sort(([left], [right]) => left - right);
        const consistentEntries = rawEntries.filter(([, entry]) => !Number.isFinite(entry.depth) || entry.depth >= targetDepth - 1);
        const chosenEntries = consistentEntries.length ? consistentEntries : rawEntries;
        const alternatives = chosenEntries.map(([rank, entry]) => ({
          rank,
          rawCp: active.turn === 'w' ? entry.sideCp : -entry.sideCp,
          bestMoveUci: entry.bestMoveUci,
          depth: entry.depth,
          ...(Array.isArray(entry.pv) && entry.pv.length ? { pv: entry.pv } : {}),
          ...(entry.mate === undefined ? {} : { mate: active.turn === 'w' ? entry.mate : -entry.mate })
        }));
        active.resolve({
          rawCp: whiteCp,
          score: mateWhite === undefined ? `${whiteCp >= 0 ? '+' : ''}${(whiteCp / 100).toFixed(1)}` : `#M${mateWhite}`,
          bestMove: bestMoveUci,
          bestMoveUci,
          ...(Array.isArray(topLine.pv) && topLine.pv.length ? { pv: topLine.pv } : {}),
          alternatives,
          consistentDepth: targetDepth,
          multiPvCount: alternatives.length,
          depth: active.reachedDepth || active.depth,
          engineName: this.engineName || path.basename(this.binary),
          settings: ENGINE_SETTINGS
        });
        this.runNext();
      }
    }
  }

  fail(error) {
    clearTimeout(this.initializationTimeout);
    this.initializationTimeout = null;
    const child = this.process;
    const notify = Boolean(child) && !this.fatalNotified;
    this.fatalNotified = true;
    this.process = null;
    this.buffer = '';
    this.stderrTail = '';
    this.engineReady = false;
    this.initializationPhase = null;
    if (this.active) {
      clearTimeout(this.active.timeout);
      if (this.active.startTimer) clearTimeout(this.active.startTimer);
      this.clearAbortHandler(this.active);
      this.active.linesByPv?.clear();
      this.active.reject(error);
      this.active = null;
    }
    for (const item of this.queue.splice(0)) {
      if (item.startTimer) clearTimeout(item.startTimer);
      this.clearAbortHandler(item);
      item.reject(error);
    }
    if (child) {
      try { child.stdout?.removeAllListeners?.(); } catch (_err) { /* ignore */ }
      try { child.stderr?.removeAllListeners?.(); child.stderr?.on?.('error', () => {}); } catch (_err) { /* ignore */ }
      try { child.stdin?.removeAllListeners?.(); child.stdin?.on?.('error', () => {}); } catch (_err) { /* ignore */ }
      try { child.removeAllListeners?.(); child.on?.('error', () => {}); } catch (_err) { /* ignore */ }
      if (!child.killed && typeof child.kill === 'function') {
        try { child.kill(); } catch (_err) { /* ignore */ }
        if (typeof child.pid === 'number' && child.exitCode == null && child.signalCode == null) {
          const forceKillTimer = setTimeout(() => {
            if (child.exitCode == null && child.signalCode == null) {
              try { child.kill('SIGKILL'); } catch (_err) { /* ignore */ }
            }
          }, FORCE_KILL_DELAY_MS);
          forceKillTimer.unref?.();
          child.once?.('exit', () => clearTimeout(forceKillTimer));
        }
      }
    }
    if (notify) this.onFatal?.(error);
  }

  analyze(fen, depth = 14, onUpdate, signal, multiPv = 1) {
    return new Promise((resolve, reject) => {
      // A newline would smuggle an extra UCI command past the `position fen ...` line.
      if (typeof fen !== 'string' || /[\r\n]/.test(fen)) { reject(engineError(ENGINE_ERROR_CODES.INVALID_FEN, 'Invalid FEN')); return; }
      if (!this.process || this.process.killed || this.process.exitCode != null) this.ensureProcess();
      const item = { id: ++this.requestSequence, fen, depth, onUpdate, signal, multiPv: Number.isInteger(multiPv) ? Math.max(1, Math.min(3, multiPv)) : 1, resolve, reject };
      if (signal?.aborted) { reject(engineError(ENGINE_ERROR_CODES.ABORTED, 'Analysis cancelled')); return; }
      item.startTimer = setTimeout(() => {
        const queuedIndex = this.queue.indexOf(item);
        if (queuedIndex === -1) return;
        this.queue.splice(queuedIndex, 1);
        this.clearAbortHandler(item);
        reject(errorWithCode('Engine did not start analysis within 10 seconds.', 'ENGINE_START_TIMEOUT'));
      }, START_TIMEOUT_MS);
      if (signal) {
        item.abortHandler = () => {
          const active = this.active?.id === item.id ? this.active : null;
          if (active) {
            active.cancelled = true;
            active.onUpdate = null;
            if (active.phase === 'searching') this.write('stop\n');
            return;
          }
          const queuedIndex = this.queue.findIndex((queued) => queued.id === item.id);
          if (queuedIndex !== -1) {
            const queued = this.queue.splice(queuedIndex, 1)[0];
            if (queued.startTimer) clearTimeout(queued.startTimer);
            this.clearAbortHandler(queued);
            reject(engineError(ENGINE_ERROR_CODES.ABORTED, 'Analysis cancelled'));
          }
        };
        signal.addEventListener('abort', item.abortHandler, { once: true });
      }
      this.queue.push(item);
      this.runNext();
    });
  }

  runNext() {
    if (this.active || !this.queue.length) return;
    if (!this.process || this.process.killed || this.process.exitCode != null) {
      if (!this.ensureProcess()) return;
    }
    if (!this.engineReady) return;
    const item = this.queue.shift();
    if (item.startTimer) clearTimeout(item.startTimer);
    item.startTimer = null;
    const turn = item.fen.split(/\s+/)[1] || 'w';
    // Scale the per-search timeout with requested depth (30 s base + 3 s per ply, capped at 5 min)
    // so deep reviews on a single thread are not cut off prematurely.
    const searchTimeout = setTimeout(() => this.fail(errorWithCode('Engine analysis timed out.', 'ENGINE_ANALYSIS_TIMEOUT')), Math.min(30000 + item.depth * 3000, 300000));
    this.active = { ...item, turn, phase: 'clearing-hash', sideCp: 0, hasEval: false, reachedDepth: item.depth, lastUpdateAt: 0, linesByPv: new Map(), timeout: searchTimeout };
    this.write(`setoption name Clear Hash\nsetoption name MultiPV value ${this.active.multiPv || 1}\nisready\n`);
  }
}

class EnginePool {
  constructor(binary, workerCount = 2, workerFactory = null, options = {}) {
    this.binary = binary;
    this.maxWorkers = Number.isInteger(workerCount) ? Math.max(1, Math.min(10, workerCount)) : 2;
    const perWorkerHashMb = Math.max(32, Math.floor(ENGINE_SETTINGS.hashMb / this.maxWorkers));
    this.workerFactory = typeof workerFactory === 'function'
      ? workerFactory
      : (engineBinary) => new UciWorker(engineBinary, { maxHashMb: perWorkerHashMb });
    this.maxQueueLength = Number.isInteger(options.maxQueueLength) && options.maxQueueLength > 0
      ? options.maxQueueLength
      : MAX_ENGINE_QUEUE_LENGTH;
    this.workers = [];
    this.available = [];
    this.busyWorkers = new Set();
    this.interactiveQueue = [];
    this.batchQueue = [];
    this.interactiveBurst = 0;
    this.shuttingDown = false;
    this.scaleDownDelayMs = options.scaleDownDelayMs ?? 30000;
    this.startTimeoutMs = Number.isFinite(options.startTimeoutMs) ? Math.max(1, options.startTimeoutMs) : START_TIMEOUT_MS;
    this.schedule = options.setTimeoutFn || setTimeout;
    this.cancelSchedule = options.clearTimeoutFn || clearTimeout;
    this.scaleDownTimer = null;
    this.restartTimer = null;
    this.probeTimer = null;
    this.restartAttempt = 0;
    this.health = {
      probeStarted: false,
      probeInFlight: false,
      probePromise: null,
      probeOk: false,
      probeSkipped: false,
      idleRetired: false,
      // True while an idle-retired pool is starting a worker on demand. The
      // pool is healthy but not ready yet, so health must say "warming"
      // instead of "offline".
      waking: false,
      lastProbeAt: null,
      lastProbeMs: null,
      lastProbeError: null,
      lastError: null,
      lastErrorAt: null,
      lastSuccessAt: null,
      restarts: 0,
      nextRestartAt: null,
      engineName: null
    };
  }

  binaryExists() {
    return fs.existsSync(this.binary);
  }

  binaryHint() {
    if (this.binaryExists()) return '';
    return `Stockfish was not found at ${this.binary}. Set STOCKFISH_PATH to the executable, or place stockfish.exe at ${path.join(__dirname, '..', '..', '..', 'stockfish.exe')}.`;
  }

  workerReady(worker) {
    const ready = typeof worker.isReady === 'function' ? worker.isReady() : true;
    if (ready) this.health.waking = false;
    return ready;
  }

  createWorker() {
    const wasRetired = Boolean(this.health.idleRetired);
    const worker = this.workerFactory(this.binary);
    if (worker && typeof worker === 'object') {
      worker.onFatal = (error) => this.handleWorkerFatal(worker, error);
      worker.onExit = (error) => this.handleWorkerExit(worker, error);
    }
    this.workers.push(worker);
    this.available.push(worker);
    this.health.idleRetired = false;
    if (wasRetired) this.health.waking = true;
    return worker;
  }

  hasReadyWorker() {
    return this.workers.some((worker) => this.workerReady(worker));
  }

  handleWorkerFatal(worker, error) {
    const index = this.workers.indexOf(worker);
    if (index === -1) return;
    this.workers.splice(index, 1);
    this.available = this.available.filter((item) => item !== worker);
    this.busyWorkers.delete(worker);
    this.health.lastError = error?.message || 'Stockfish worker failed';
    this.health.lastErrorAt = new Date().toISOString();
    this.health.probeOk = false;
    this.health.waking = false;
    this.health.restarts += 1;
    if (!this.shuttingDown) this.scheduleRestart();
    this.armQueuedTimeouts();
    this.pump();
  }

  handleWorkerExit(_worker, error) {
    if (!error?.message) return;
    this.health.lastError = error.message;
    this.health.lastErrorAt = new Date().toISOString();
    this.health.probeOk = false;
    this.health.waking = false;
  }

  armStartTimeout(item) {
    if (item.startTimer || this.hasReadyWorker()) return;
    item.startTimer = setTimeout(() => {
      const pending = item.queue === 'batch' ? this.batchQueue : this.interactiveQueue;
      const index = pending.indexOf(item);
      if (index === -1) return;
      pending.splice(index, 1);
      this.clearAbortHandler(item);
      const error = errorWithCode(`Engine did not start analysis within 10 seconds. Check /api/health for the engine state.${this.health.lastError ? ` Last error: ${this.health.lastError}` : ''}`, 'ENGINE_START_TIMEOUT');
      this.health.lastError = error.message;
      this.health.lastErrorAt = new Date().toISOString();
      item.reject(error);
      this.notifyQueue();
      this.pump();
    }, this.startTimeoutMs);
  }

  armQueuedTimeouts() {
    for (const item of [...this.interactiveQueue, ...this.batchQueue]) this.armStartTimeout(item);
  }

  scheduleRestart() {
    if (this.shuttingDown || this.restartTimer) return;
    const attempt = Math.min(this.restartAttempt, 6);
    const delay = Math.min(RESTART_MAX_MS, RESTART_BASE_MS * (2 ** attempt));
    this.restartAttempt += 1;
    this.health.nextRestartAt = new Date(Date.now() + delay).toISOString();
    this.restartTimer = this.schedule(() => {
      this.restartTimer = null;
      this.health.nextRestartAt = null;
      this.probe({ allowSpawn: true }).catch(() => {});
    }, delay);
    this.restartTimer?.unref?.();
  }

  clearScaleDownTimer() {
    if (this.scaleDownTimer === null) return;
    this.cancelSchedule(this.scaleDownTimer);
    this.scaleDownTimer = null;
  }

  scaleUpToDemand() {
    const demand = this.busyWorkers.size + this.interactiveQueue.length + this.batchQueue.length;
    while (!this.shuttingDown && this.workers.length < Math.min(this.maxWorkers, demand)) this.createWorker();
  }

  shouldScaleDown() {
    return this.workers.length > 0
      && this.interactiveQueue.length === 0
      && this.batchQueue.length === 0
      && this.busyWorkers.size <= Math.floor(this.workers.length / 2);
  }

  scheduleScaleDown() {
    if (!this.shouldScaleDown() || this.scaleDownTimer !== null) return;
    this.scaleDownTimer = this.schedule(() => {
      this.scaleDownTimer = null;
      if (!this.shouldScaleDown()) return;
      for (const worker of [...this.available]) {
        this.available.splice(this.available.indexOf(worker), 1);
        this.workers.splice(this.workers.indexOf(worker), 1);
        worker.onFatal = null;
        worker.onExit = null;
        worker.fail?.(new Error('Engine worker retired after idle cooldown'));
      }
      this.health.idleRetired = this.workers.length === 0;
    }, this.scaleDownDelayMs);
    this.scaleDownTimer.unref?.();
  }

  clearAbortHandler(item) {
    if (item.signal && item.abortHandler) item.signal.removeEventListener('abort', item.abortHandler);
  }

  analyze(fen, depth = 14, onUpdate, signal, queue = 'interactive', multiPv = 1, onQueue = null) {
    return new Promise((resolve, reject) => {
      if (this.shuttingDown) { reject(engineError(ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE, 'Engine shut down')); return; }
      if (typeof fen !== 'string' || /[\r\n]/.test(fen)) { reject(engineError(ENGINE_ERROR_CODES.INVALID_FEN, 'Invalid FEN')); return; }
      if (signal?.aborted) { reject(engineError(ENGINE_ERROR_CODES.ABORTED, 'Analysis cancelled')); return; }
      if (this.interactiveQueue.length + this.batchQueue.length >= this.maxQueueLength) {
        reject(engineError(ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE, 'Engine analysis queue is full'));
        return;
      }
      const item = { fen, depth, onUpdate, signal, onQueue, multiPv: Number.isInteger(multiPv) ? Math.max(1, Math.min(3, multiPv)) : 1, resolve, reject, queue: queue === 'batch' ? 'batch' : 'interactive' };
      // A busy worker is useful capacity: wait for it instead of failing the
      // request. The deadline only applies while no worker can accept work.
      this.armStartTimeout(item);
      item.abortHandler = () => {
        const pendingQueue = item.queue === 'batch' ? this.batchQueue : this.interactiveQueue;
        const queuedIndex = pendingQueue.indexOf(item);
        if (queuedIndex === -1) return;
        pendingQueue.splice(queuedIndex, 1);
        if (item.startTimer) clearTimeout(item.startTimer);
        this.clearAbortHandler(item);
        reject(engineError(ENGINE_ERROR_CODES.ABORTED, 'Analysis cancelled'));
        this.notifyQueue();
        this.pump();
      };
      signal?.addEventListener('abort', item.abortHandler, { once: true });
      (item.queue === 'batch' ? this.batchQueue : this.interactiveQueue).push(item);
      this.notifyQueue();
      this.pump();
    });
  }

  notifyQueue() {
    for (const [name, pending] of [['interactive', this.interactiveQueue], ['batch', this.batchQueue]]) {
      pending.forEach((item, index) => {
        item.onQueue?.({
          queue: name,
          position: index + 1,
          ahead: index,
          total: pending.length,
          message: index === 0 ? "You're next in line." : `${index} ahead of you.`
        });
      });
    }
  }

  takeNext() {
    if (this.interactiveQueue.length && this.batchQueue.length) {
      if (this.interactiveBurst >= 3) {
        this.interactiveBurst = 0;
        return this.batchQueue.shift();
      }
      this.interactiveBurst += 1;
      return this.interactiveQueue.shift();
    }
    if (this.interactiveQueue.length) {
      this.interactiveBurst = Math.min(3, this.interactiveBurst + 1);
      return this.interactiveQueue.shift();
    }
    if (this.batchQueue.length) {
      this.interactiveBurst = 0;
      return this.batchQueue.shift();
    }
    return null;
  }

  pump() {
    if (this.shuttingDown) return;
    this.scaleUpToDemand();
    while (!this.shuttingDown && this.available.length) {
      const item = this.takeNext();
      if (!item) break;
      const worker = this.available.shift();
      this.busyWorkers.add(worker);
      if (item.startTimer) {
        clearTimeout(item.startTimer);
        item.startTimer = null;
      }
      this.clearAbortHandler(item);
      item.onQueue?.({ queue: item.queue, position: 1, ahead: 0, total: 1, message: 'Starting analysis now.' });
      this.notifyQueue();
      let analysis;
      try { analysis = worker.analyze(item.fen, item.depth, item.onUpdate, item.signal, item.multiPv); }
      catch (error) { analysis = Promise.reject(error); }
      analysis.then(item.resolve, item.reject)
        .finally(() => {
          this.busyWorkers.delete(worker);
          if (!this.shuttingDown && this.workers.includes(worker)) this.available.push(worker);
          this.pump();
        });
    }
    if (this.shouldScaleDown()) this.scheduleScaleDown();
    else this.clearScaleDownTimer();
  }

  async probe({ allowSpawn = false } = {}) {
    if (this.shuttingDown) throw engineError(ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE, 'Engine shut down');
    if (this.health.probeInFlight) return this.health.probePromise;
    this.health.probeInFlight = true;
    this.health.probeSkipped = false;
    this.health.probePromise = this.runProbe(allowSpawn)
      .finally(() => {
        this.health.probeInFlight = false;
        this.health.probePromise = null;
      });
    return this.health.probePromise;
  }

  async runProbe(allowSpawn = false) {
    this.health.lastProbeAt = new Date().toISOString();
    this.health.lastProbeError = null;
    this.health.probeOk = false;
    if (!this.binaryExists()) {
      const error = errorWithCode(`Stockfish binary is missing. ${this.binaryHint()}`, 'ENGINE_BINARY_MISSING');
      this.health.lastError = error.message;
      this.health.lastErrorAt = new Date().toISOString();
      this.health.lastProbeError = error.message;
      throw error;
    }
    // A probe is a real search. Never compete with review work for a worker;
    // a ready/busy worker is already evidence that the engine is alive.
    if (this.busyWorkers.size > 0) {
      this.health.probeSkipped = true;
      this.health.probeOk = true;
      this.health.lastProbeMs = 0;
      this.health.lastProbeError = null;
      return this.status();
    }
    let worker = this.available.find((candidate) => this.workerReady(candidate));
    if (!worker && this.workers.length < this.maxWorkers && (allowSpawn || !this.health.idleRetired)) {
      worker = this.createWorker();
    }
    if (!worker) {
      if (!this.workers.length && this.health.idleRetired) {
        this.health.probeSkipped = true;
        this.health.probeOk = false;
        this.health.lastProbeMs = 0;
        this.health.lastProbeError = 'Engine is idle; it will start on demand.';
        return this.status();
      }
      // Every worker is busy. If one is already initialized, analysis is
      // genuinely available; do not queue a probe behind a long review.
      if (this.workers.some((candidate) => this.workerReady(candidate))) {
        this.health.probeSkipped = true;
        this.health.probeOk = true;
        this.health.lastProbeMs = 0;
        return this.status();
      }
      const error = errorWithCode('No Stockfish worker is available to probe.', 'ENGINE_PROBE_UNAVAILABLE');
      this.health.lastError = error.message;
      this.health.lastErrorAt = new Date().toISOString();
      this.health.lastProbeError = error.message;
      throw error;
    }
    if (this.available.includes(worker)) this.available.splice(this.available.indexOf(worker), 1);
    this.busyWorkers.add(worker);
    const started = Date.now();
    let timer;
    try {
      const result = await Promise.race([
        worker.analyze(PROBE_FEN, 1, null, null, 1),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(errorWithCode('Engine probe timed out after 5 seconds.', 'ENGINE_PROBE_TIMEOUT')), PROBE_TIMEOUT_MS);
          timer.unref?.();
        })
      ]);
      clearTimeout(timer);
      this.health.probeOk = true;
      this.health.lastProbeError = null;
      this.health.lastProbeMs = Date.now() - started;
      this.health.lastSuccessAt = new Date().toISOString();
      this.health.engineName = result?.engineName || worker.engineName || null;
      this.restartAttempt = 0;
      return this.status();
    } catch (error) {
      this.health.lastError = error.message;
      this.health.lastErrorAt = new Date().toISOString();
      this.health.lastProbeError = error.message;
      worker.onFatal = null;
      try { worker.fail?.(error); } catch (_failError) { /* best effort */ }
      this.available = this.available.filter((item) => item !== worker);
      this.workers = this.workers.filter((item) => item !== worker);
      if (!this.shuttingDown) {
        this.health.restarts += 1;
        this.scheduleRestart();
      }
      throw error;
    } finally {
      clearTimeout(timer);
      this.busyWorkers.delete(worker);
      if (this.health.probeOk && !this.shuttingDown && this.workers.includes(worker) && !this.available.includes(worker)) {
        this.available.push(worker);
      }
      this.pump();
    }
  }

  startHealthMonitor() {
    if (this.health.probeStarted) return;
    this.health.probeStarted = true;
    this.probe({ allowSpawn: true }).catch(() => {});
    this.probeTimer = setInterval(() => { this.probe().catch(() => {}); }, PROBE_INTERVAL_MS);
    this.probeTimer.unref?.();
  }

  stopHealthMonitor() {
    if (this.probeTimer) clearInterval(this.probeTimer);
    this.probeTimer = null;
    if (this.restartTimer) this.cancelSchedule(this.restartTimer);
    this.restartTimer = null;
  }

  status() {
    const binaryExists = this.binaryExists();
    const readyWorkers = this.workers.filter((worker) => this.workerReady(worker)).length;
    // Cold start only: the first engine has not completed a probe yet. A crash
    // after a successful start stays "offline" so the UI can offer Retry;
    // this flag deliberately does not cover restart backoff.
    const warmingUp = Boolean(binaryExists
      && readyWorkers === 0
      && !this.health.idleRetired
      && (this.health.waking
        || (!this.health.lastSuccessAt
          && (this.workers.length > 0 || Boolean(this.restartTimer) || !this.health.probeStarted))));
    return {
      configured: Boolean(this.binary),
      binaryExists,
      available: binaryExists && readyWorkers > 0,
      warmingUp,
      lazyStart: Boolean(binaryExists && this.health.idleRetired && this.workers.length === 0),
      path: this.binary,
      hint: binaryExists ? '' : this.binaryHint(),
      workers: this.workers.length,
      readyWorkers,
      maxWorkers: this.maxWorkers,
      busyWorkers: this.busyWorkers.size,
      queuedInteractive: this.interactiveQueue.length,
      queuedBatch: this.batchQueue.length,
      queueLength: this.interactiveQueue.length + this.batchQueue.length,
      engineName: this.health.engineName,
      lastError: this.health.lastError,
      lastErrorAt: this.health.lastErrorAt,
      lastProbeAt: this.health.lastProbeAt,
      lastProbeMs: this.health.lastProbeMs,
      lastProbeError: this.health.lastProbeError,
      lastSuccessAt: this.health.lastSuccessAt,
      restarts: this.health.restarts,
      nextRestartAt: this.health.nextRestartAt,
      probeSkipped: this.health.probeSkipped,
      settings: ENGINE_SETTINGS
    };
  }

  shutdown(error = engineError(ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE, 'Engine shut down')) {
    if (this.shuttingDown) return;
    this.stopHealthMonitor();
    this.clearScaleDownTimer();
    this.shuttingDown = true;
    for (const item of [...this.interactiveQueue, ...this.batchQueue]) {
      if (item.startTimer) clearTimeout(item.startTimer);
      this.clearAbortHandler(item);
      item.reject(error);
    }
    this.interactiveQueue = [];
    this.batchQueue = [];
    for (const worker of this.workers) {
      worker.onFatal = null;
      worker.onExit = null;
      worker.fail(error);
    }
    this.available = [];
    this.workers = [];
    this.busyWorkers.clear();
  }
}

function resolveBundledStockfishScript(repoRoot) {
  const localCandidates = [
    path.join(repoRoot, 'node_modules', 'stockfish', 'bin', 'stockfish-19-lite-single.js'),
    path.join(repoRoot, 'node_modules', 'stockfish', 'scripts', 'cli.js')
  ];
  for (const candidate of localCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  for (const spec of ['stockfish/bin/stockfish-19-lite-single.js', 'stockfish/scripts/cli.js']) {
    try {
      const resolved = require.resolve(spec);
      if (resolved && fs.existsSync(resolved)) return resolved;
    } catch (_error) {
      /* Package not installed in this resolution path. */
    }
  }
  return null;
}

function resolveDefaultStockfishBinary() {
  if (process.env.STOCKFISH_PATH) return process.env.STOCKFISH_PATH;
  const repoRoot = path.join(__dirname, '..', '..', '..');
  const candidates = [
    path.join(repoRoot, 'stockfish.exe'),
    path.join(repoRoot, 'stockfish'),
    '/usr/games/stockfish',
    '/usr/bin/stockfish',
    '/usr/local/bin/stockfish',
    '/opt/homebrew/bin/stockfish'
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const bundled = resolveBundledStockfishScript(repoRoot);
  if (bundled) return bundled;
  return path.join(repoRoot, process.platform === 'win32' ? 'stockfish.exe' : 'stockfish');
}

const binary = resolveDefaultStockfishBinary();
// Default to at most two workers (one per logical CPU when fewer exist) to keep
// server Stockfish RAM bounded; env override STOCKFISH_WORKERS allows 1-10.
const workerCount = readIntegerSetting('STOCKFISH_WORKERS', Math.min(os.cpus().length, 2), 1, 10);
const enginePool = new EnginePool(binary, workerCount);

async function engineHealth({ force = false } = {}) {
  const stale = !enginePool.health.lastProbeAt || (Date.now() - new Date(enginePool.health.lastProbeAt).getTime() >= PROBE_INTERVAL_MS);
  if ((force || stale) && !enginePool.shuttingDown) {
    try { await enginePool.probe(); } catch (_error) { /* status carries the reason */ }
  }
  return enginePool.status();
}

async function ensureEngineReady({ timeoutMs = 12_000 } = {}) {
  let current = enginePool.status();
  if (current.available) return current;
  // The pool retires its workers after an idle period and then reports
  // lazyStart with neither available nor warmingUp. Reviews and analysis are
  // the on-demand wake-up call: spawn explicitly, or every request after the
  // idle timeout would answer 503 until something else created a worker.
  if (current.lazyStart) {
    try { await enginePool.probe({ allowSpawn: true }); } catch (_error) { /* status carries the reason */ }
    current = enginePool.status();
  }
  const deadline = Date.now() + timeoutMs;
  while (!current.available && current.warmingUp && Date.now() < deadline) {
    try { await enginePool.probe({ allowSpawn: true }); } catch (_error) { /* status carries the reason */ }
    current = enginePool.status();
    if (!current.available && current.warmingUp) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(500, Math.max(0, deadline - Date.now()))));
    }
  }
  return current;
}

function startEngineHealthMonitor() {
  enginePool.startHealthMonitor();
}

module.exports = {
  UciWorker,
  EnginePool,
  enginePool,
  binary,
  startEngineHealthMonitor,
  engineHealth,
  ensureEngineReady,
  probeEngine: () => enginePool.probe(),
  EngineError,
  ENGINE_ERROR_CODES,
  analyze: (fen, depth, onUpdate, signal, multiPv = 1, onQueue = null) => enginePool.analyze(fen, depth, onUpdate, signal, 'interactive', multiPv, onQueue),
  analyzeBatch: (fen, depth, onUpdate, signal, multiPv = 1, onQueue = null) => enginePool.analyze(fen, depth, onUpdate, signal, 'batch', multiPv, onQueue),
  shutdown: () => enginePool.shutdown(),
  engineSettings: ENGINE_SETTINGS,
  engineStatus: () => enginePool.status()
};
