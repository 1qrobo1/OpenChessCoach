const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

function readIntegerSetting(name, fallback, minimum, maximum) {
  const configured = Number(process.env[name] || fallback);
  return Number.isInteger(configured) ? Math.max(minimum, Math.min(maximum, configured)) : fallback;
}

const ENGINE_SETTINGS = Object.freeze({ threads: 1, hashMb: readIntegerSetting('STOCKFISH_HASH_MB', 256, 256, 512), clearHashPerPosition: true });

class UciWorker {
  constructor(binary, options = {}) {
    this.binary = binary;
    this.spawnProcess = options.spawnProcess || spawn;
    this.queue = [];
    this.active = null;
    this.process = null;
    this.buffer = '';
    this.engineReady = false;
    this.initializationPhase = null;
    this.initializationTimeout = null;
    this.engineName = null;
    this.requestSequence = 0;
  }

  clearAbortHandler(item) {
    if (item?.signal && item.abortHandler) item.signal.removeEventListener('abort', item.abortHandler);
  }

  ensureProcess() {
    if (this.process && !this.process.killed && this.process.exitCode === null) return;
    const process = this.spawnProcess(this.binary);
    this.process = process;
    this.engineReady = false;
    this.initializationPhase = 'uci';
    this.initializationTimeout = setTimeout(() => {
      if (this.process === process) this.fail(new Error('Engine initialization timeout'));
    }, 10000);
    process.stdout.on('data', (chunk) => {
      if (this.process === process) this.consume(chunk.toString());
    });
    // A dead engine's stdin raises async EPIPE/'error' events; without a listener
    // they surface as uncaught exceptions and take down the API process.
    process.stdin.on('error', (error) => {
      if (this.process === process) this.fail(error);
    });
    // Drain stderr so a noisy engine can never block on a full OS pipe.
    process.stderr.on('data', () => {});
    process.stderr.on('error', () => {});
    process.on('error', (error) => {
      if (this.process === process) this.fail(error);
    });
    process.on('exit', () => {
      if (this.process === process) this.fail(new Error('Engine exited'));
    });
    process.stdin.write('uci\n');
  }

  consume(chunk) {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';
    for (const line of lines.map((item) => item.trim())) {
      if (line.startsWith('id name ')) this.engineName = line.slice('id name '.length);
      if (line === 'uciok' && this.initializationPhase === 'uci') {
        this.initializationPhase = 'options';
        this.process.stdin.write(`setoption name Threads value ${ENGINE_SETTINGS.threads}\nsetoption name Hash value ${ENGINE_SETTINGS.hashMb}\nisready\n`);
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
            this.clearAbortHandler(active);
            active.reject(new Error('Analysis cancelled'));
            this.runNext();
          } else {
            this.active.phase = 'searching';
            this.process.stdin.write(`position fen ${this.active.fen}\ngo depth ${this.active.depth}\n`);
          }
        }
        continue;
      }
      if (!this.active || this.active.phase !== 'searching') continue;
      const cp = line.match(/score cp (-?\d+)/);
      const mate = line.match(/score mate (-?\d+)/);
      const depth = line.match(/depth (\d+)/);
      const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
      const pv = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/);
      if (line.startsWith('info ') && depth && (cp || mate) && pv) {
        const active = this.active;
        const sideCp = cp ? Number(cp[1]) : Number(mate[1]) >= 0 ? 10000 - Number(mate[1]) * 100 : -10000 - Math.abs(Number(mate[1])) * 100;
        const mateIn = mate ? Number(mate[1]) : undefined;
        active.linesByPv ||= new Map();
        const previous = active.linesByPv.get(multipv);
        if (!previous || Number(depth[1]) >= previous.depth) active.linesByPv.set(multipv, { sideCp, mate: mateIn, depth: Number(depth[1]), bestMoveUci: pv[1] });
        if (multipv === 1) {
          active.sideCp = sideCp;
          active.mate = mateIn;
          active.reachedDepth = Number(depth[1]);
          if (!active.cancelled) {
            const whiteCp = active.turn === 'w' ? sideCp : -sideCp;
            const mateWhite = mateIn === undefined ? undefined : active.turn === 'w' ? mateIn : -mateIn;
            active.onUpdate?.({
              rawCp: whiteCp,
              score: mateWhite === undefined ? `${whiteCp >= 0 ? '+' : ''}${(whiteCp / 100).toFixed(1)}` : `#M${mateWhite}`,
              bestMove: pv[1],
              bestMoveUci: pv[1],
              depth: active.reachedDepth,
              engineName: this.engineName || path.basename(this.binary),
              settings: ENGINE_SETTINGS
            });
          }
        }
      }
      if (line.startsWith('bestmove')) {
        const bestMoveUci = line.split(/\s+/)[1] || '';
        const active = this.active;
        this.active = null;
        clearTimeout(active.timeout);
        this.clearAbortHandler(active);
        if (active.cancelled) {
          active.reject(new Error('Analysis cancelled'));
          this.runNext();
          continue;
        }
        const topLine = active.linesByPv?.get(1);
        const sideCp = topLine?.sideCp ?? active.sideCp;
        const mate = topLine?.mate ?? active.mate;
        const whiteCp = active.turn === 'w' ? sideCp : -sideCp;
        const mateWhite = mate === undefined ? undefined : active.turn === 'w' ? mate : -mate;
        const alternatives = [...(active.linesByPv || new Map()).entries()]
          .sort(([left], [right]) => left - right)
          .map(([rank, line]) => ({
            rank,
            rawCp: active.turn === 'w' ? line.sideCp : -line.sideCp,
            bestMoveUci: line.bestMoveUci,
            depth: line.depth,
            ...(line.mate === undefined ? {} : { mate: active.turn === 'w' ? line.mate : -line.mate })
          }));
        active.resolve({
          rawCp: whiteCp,
          score: mateWhite === undefined ? `${whiteCp >= 0 ? '+' : ''}${(whiteCp / 100).toFixed(1)}` : `#M${mateWhite}`,
          bestMove: bestMoveUci,
          bestMoveUci,
          alternatives,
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
    const process = this.process;
    this.process = null;
    this.engineReady = false;
    this.initializationPhase = null;
    if (this.active) {
      clearTimeout(this.active.timeout);
      this.clearAbortHandler(this.active);
      this.active.reject(error);
      this.active = null;
    }
    for (const item of this.queue.splice(0)) {
      this.clearAbortHandler(item);
      item.reject(error);
    }
    if (process && !process.killed) process.kill();
  }

  analyze(fen, depth = 14, onUpdate, signal, multiPv = 1) {
    return new Promise((resolve, reject) => {
      // A newline would smuggle an extra UCI command past the `position fen ...` line.
      if (typeof fen !== 'string' || /[\r\n]/.test(fen)) { reject(new Error('Invalid FEN')); return; }
      const item = { id: ++this.requestSequence, fen, depth, onUpdate, signal, multiPv: Number.isInteger(multiPv) ? Math.max(1, Math.min(3, multiPv)) : 1, resolve, reject };
      if (signal?.aborted) { reject(new Error('Analysis cancelled')); return; }
      if (signal) {
        item.abortHandler = () => {
          const active = this.active?.id === item.id ? this.active : null;
          if (active) {
            active.cancelled = true;
            active.onUpdate = null;
            if (active.phase === 'searching' && this.process && !this.process.killed) {
              try { this.process.stdin.write('stop\n'); } catch (_error) { /* Engine shutdown will reject the request. */ }
            }
            return;
          }
          const queuedIndex = this.queue.findIndex((queued) => queued.id === item.id);
          if (queuedIndex !== -1) {
            this.queue.splice(queuedIndex, 1);
            this.clearAbortHandler(item);
            reject(new Error('Analysis cancelled'));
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
    if (!this.process || this.process.killed || this.process.exitCode !== null) {
      this.ensureProcess();
      return;
    }
    if (!this.engineReady) return;
    const item = this.queue.shift();
    const turn = item.fen.split(/\s+/)[1] || 'w';
    // Scale the per-search timeout with requested depth (30 s base + 3 s per ply, capped at 5 min)
    // so deep reviews on a single thread are not cut off prematurely.
    this.active = { ...item, turn, phase: 'clearing-hash', sideCp: 0, reachedDepth: item.depth, linesByPv: new Map(), timeout: setTimeout(() => this.fail(new Error('Engine timeout')), Math.min(30000 + item.depth * 3000, 300000)) };
    this.process.stdin.write(`setoption name Clear Hash\nsetoption name MultiPV value ${this.active.multiPv || 1}\nisready\n`);
  }
}

class EnginePool {
  constructor(binary, workerCount = 2, workerFactory = (engineBinary) => new UciWorker(engineBinary), options = {}) {
    this.binary = binary;
    this.maxWorkers = Number.isInteger(workerCount) ? Math.max(1, Math.min(10, workerCount)) : 2;
    this.workerFactory = workerFactory;
    this.workers = [];
    this.available = [];
    this.busyWorkers = new Set();
    this.interactiveQueue = [];
    this.batchQueue = [];
    this.interactiveBurst = 0;
    this.shuttingDown = false;
    this.scaleDownDelayMs = options.scaleDownDelayMs ?? 60000;
    this.schedule = options.setTimeoutFn || setTimeout;
    this.cancelSchedule = options.clearTimeoutFn || clearTimeout;
    this.scaleDownTimer = null;
  }

  createWorker() {
    const worker = this.workerFactory(this.binary);
    this.workers.push(worker);
    this.available.push(worker);
    return worker;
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
        worker.fail?.(new Error('Engine worker retired after idle cooldown'));
      }
    }, this.scaleDownDelayMs);
    this.scaleDownTimer.unref?.();
  }

  clearAbortHandler(item) {
    if (item.signal && item.abortHandler) item.signal.removeEventListener('abort', item.abortHandler);
  }

  analyze(fen, depth = 14, onUpdate, signal, queue = 'interactive', multiPv = 1) {
    return new Promise((resolve, reject) => {
      if (this.shuttingDown) { reject(new Error('Engine shut down')); return; }
      if (typeof fen !== 'string' || /[\r\n]/.test(fen)) { reject(new Error('Invalid FEN')); return; }
      if (signal?.aborted) { reject(new Error('Analysis cancelled')); return; }
      const item = { fen, depth, onUpdate, signal, multiPv: Number.isInteger(multiPv) ? Math.max(1, Math.min(3, multiPv)) : 1, resolve, reject, queue: queue === 'batch' ? 'batch' : 'interactive' };
      item.abortHandler = () => {
        const pendingQueue = item.queue === 'batch' ? this.batchQueue : this.interactiveQueue;
        const queuedIndex = pendingQueue.indexOf(item);
        if (queuedIndex === -1) return;
        pendingQueue.splice(queuedIndex, 1);
        this.clearAbortHandler(item);
        reject(new Error('Analysis cancelled'));
        this.pump();
      };
      signal?.addEventListener('abort', item.abortHandler, { once: true });
      (item.queue === 'batch' ? this.batchQueue : this.interactiveQueue).push(item);
      this.pump();
    });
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
      this.clearAbortHandler(item);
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

  shutdown(error = new Error('Engine shut down')) {
    if (this.shuttingDown) return;
    this.clearScaleDownTimer();
    this.shuttingDown = true;
    for (const item of [...this.interactiveQueue, ...this.batchQueue]) {
      this.clearAbortHandler(item);
      item.reject(error);
    }
    this.interactiveQueue = [];
    this.batchQueue = [];
    for (const worker of this.workers) worker.fail(error);
    this.available = [];
    this.workers = [];
    this.busyWorkers.clear();
  }
}

const binary = process.env.STOCKFISH_PATH || path.join(__dirname, '..', '..', '..', 'stockfish.exe');
// Default to at most four workers, one per logical CPU when fewer exist; env override allows 1-10.
const workerCount = readIntegerSetting('STOCKFISH_WORKERS', Math.min(os.cpus().length, 4), 1, 10);
const enginePool = new EnginePool(binary, workerCount);

module.exports = {
  UciWorker,
  EnginePool,
  analyze: (fen, depth, onUpdate, signal, multiPv = 1) => enginePool.analyze(fen, depth, onUpdate, signal, 'interactive', multiPv),
  analyzeBatch: (fen, depth, onUpdate, signal, multiPv = 1) => enginePool.analyze(fen, depth, onUpdate, signal, 'batch', multiPv),
  shutdown: () => enginePool.shutdown(),
  engineSettings: ENGINE_SETTINGS,
  engineStatus: () => ({
    configured: Boolean(binary),
    available: fs.existsSync(binary),
    path: binary,
    workers: enginePool.workers.length,
    maxWorkers: enginePool.maxWorkers,
    busyWorkers: enginePool.busyWorkers.size,
    queuedInteractive: enginePool.interactiveQueue.length,
    queuedBatch: enginePool.batchQueue.length,
    settings: ENGINE_SETTINGS
  })
};
