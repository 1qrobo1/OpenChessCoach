#!/usr/bin/env node
/**
 * Resumable 3-worker Stockfish 19 WASM depth-14 evaluator for:
 *   1. Stratified PubAPI accuracy dataset (/tmp/ml_eval/pubapi_accuracies.jsonl)
 *   2. Paired 1-PV depth-14 pass on the 19 official reference games
 *
 * Uses sequential in-game evaluation (keeping Stockfish transposition table warm
 * across consecutive plies of the same game) and persists per-game results to JSONL
 * so runs can be safely resumed across batches.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { Chess } from 'chess.js';

const require = createRequire(import.meta.url);
const { replayPgn, isBookMove, CLASSIFICATION_PROFILES } = require('../packages/chess-core/src/index.js');

const SF_BIN = path.resolve('node_modules/stockfish/bin/stockfish-19-lite-single.js');

function parseArgs(argv) {
  const opts = {
    mode: 'pubapi', // 'pubapi' or 'official19-1pv'
    input: '/tmp/ml_eval/pubapi_accuracies.jsonl',
    out: '/tmp/ml_eval/pubapi_sf14_evals.jsonl',
    depth: 14,
    multipv: 1,
    workers: 3,
    perBracket: 40,
    maxPlies: 110,
    limit: 0 // 0 = all selected
  };
  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--mode') { opts.mode = v; i += 1; }
    else if (k === '--input') { opts.input = v; i += 1; }
    else if (k === '--out') { opts.out = v; i += 1; }
    else if (k === '--depth') { opts.depth = Number(v); i += 1; }
    else if (k === '--multipv') { opts.multipv = Number(v); i += 1; }
    else if (k === '--workers') { opts.workers = Number(v); i += 1; }
    else if (k === '--per-bracket') { opts.perBracket = Number(v); i += 1; }
    else if (k === '--max-plies') { opts.maxPlies = Number(v); i += 1; }
    else if (k === '--limit') { opts.limit = Number(v); i += 1; }
  }
  return opts;
}

function terminalEval(fen) {
  try {
    const board = new Chess(fen);
    if (!board.isGameOver()) return null;
    if (board.isCheckmate()) {
      const whiteCp = board.turn() === 'w' ? -10000 : 10000;
      return { rawCp: whiteCp, mate: 0, bestMoveUci: '(none)', legalCount: 0 };
    }
    return { rawCp: 0, mate: null, bestMoveUci: '(none)', legalCount: 0 };
  } catch {
    return null;
  }
}

function legalMoveCount(fen) {
  try {
    const board = new Chess(fen);
    return board.moves().length;
  } catch {
    return 20;
  }
}

function createWorker(depth, multipv) {
  const proc = spawn(process.execPath, [SF_BIN], { stdio: ['pipe', 'pipe', 'ignore'] });
  let readyResolve = null;
  let searchResolve = null;
  let curTurn = 'w';
  let bestLine = { sideCp: 0, mate: null, bestMoveUci: '', depth: 0 };
  let buf = '';

  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    for (const line of lines) {
      if (line === 'readyok' && readyResolve) {
        const r = readyResolve;
        readyResolve = null;
        r();
      } else if (line.startsWith('info ') && searchResolve) {
        if (/\b(?:upperbound|lowerbound)\b/.test(line)) continue;
        const mpvMatch = line.match(/\bmultipv (\d+)/);
        if (mpvMatch && Number(mpvMatch[1]) !== 1) continue;
        const dMatch = line.match(/\bdepth (\d+)/);
        const cpMatch = line.match(/\bscore cp (-?\d+)/);
        const mateMatch = line.match(/\bscore mate (-?\d+)/);
        const pvMatch = line.match(/\bpv ([a-h][1-8][a-h][1-8][qrbn]?)/);
        if (!dMatch || (!cpMatch && !mateMatch)) continue;
        const d = Number(dMatch[1]);
        const mate = mateMatch ? Number(mateMatch[1]) : null;
        const sideCp = cpMatch
          ? Number(cpMatch[1])
          : mate === 0
            ? -10000
            : mate > 0
              ? Math.max(100, 10000 - mate * 100)
              : -Math.max(100, 10000 - Math.abs(mate) * 100);
        if (d >= bestLine.depth) {
          bestLine = {
            sideCp,
            mate,
            bestMoveUci: pvMatch ? pvMatch[1] : bestLine.bestMoveUci,
            depth: d
          };
        }
      } else if (line.startsWith('bestmove ') && searchResolve) {
        const bm = line.split(/\s+/)[1] || bestLine.bestMoveUci || '';
        const whiteCp = curTurn === 'w' ? bestLine.sideCp : -bestLine.sideCp;
        const mateWhite = bestLine.mate === null ? null : (curTurn === 'w' ? bestLine.mate : -bestLine.mate);
        const r = searchResolve;
        searchResolve = null;
        r({
          rawCp: whiteCp,
          mate: mateWhite,
          bestMoveUci: bm !== '(none)' ? bm : (bestLine.bestMoveUci || ''),
          depth: bestLine.depth
        });
      }
    }
  });

  const ready = new Promise((resolve) => {
    readyResolve = resolve;
    proc.stdin.write(`uci\nsetoption name Hash value 32\nsetoption name MultiPV value ${multipv}\nisready\n`);
  });

  return {
    ready,
    newGame() {
      proc.stdin.write('ucinewgame\n');
    },
    evalFen(fen) {
      const term = terminalEval(fen);
      if (term) return Promise.resolve(term);
      curTurn = String(fen).split(/\s+/)[1] === 'b' ? 'b' : 'w';
      bestLine = { sideCp: 0, mate: null, bestMoveUci: '', depth: 0 };
      return new Promise((resolve) => {
        searchResolve = resolve;
        proc.stdin.write(`position fen ${fen}\ngo depth ${depth}\n`);
      });
    },
    close() {
      try { proc.stdin.write('quit\n'); } catch {}
      try { proc.kill(); } catch {}
    }
  };
}

function selectStratifiedGames(inputPath, perBracket, maxPlies) {
  const lines = fs.readFileSync(inputPath, 'utf8').trim().split('\n');
  const byBracket = new Map();
  for (const line of lines) {
    if (!line.trim()) continue;
    const rec = JSON.parse(line);
    if (rec.ply_count < 16 || rec.ply_count > maxPlies) continue;
    if (!byBracket.has(rec.bracket)) byBracket.set(rec.bracket, []);
    byBracket.get(rec.bracket).push(rec);
  }
  const selected = [];
  const brackets = ['400-800', '800-1200', '1200-1600', '1600-2000', '2000-2400', '2400+'];
  for (const b of brackets) {
    const pool = byBracket.get(b) || [];
    // Deterministic stride across time_classes & users for maximum diversity
    pool.sort((a, c) => String(a.game_id).localeCompare(String(c.game_id)));
    const stride = Math.max(1, Math.floor(pool.length / perBracket));
    const picked = [];
    for (let i = 0; i < pool.length && picked.length < perBracket; i += stride) {
      picked.push(pool[i]);
    }
    // Fill any remainder if stride overshot
    if (picked.length < perBracket) {
      const pickedIds = new Set(picked.map((g) => g.game_id));
      for (const g of pool) {
        if (picked.length >= perBracket) break;
        if (!pickedIds.has(g.game_id)) { picked.push(g); pickedIds.add(g.game_id); }
      }
    }
    selected.push(...picked);
  }
  return selected;
}

async function evaluateGame(worker, gameRec, bookConfig) {
  const rep = replayPgn(gameRec.pgn);
  const records = rep.records || [];
  if (records.length < 6) return null;

  worker.newGame();
  const fens = [records[0].prevFen, ...records.map((r) => r.fen)];
  const evals = [];
  for (let i = 0; i < fens.length; i += 1) {
    const ev = await worker.evalFen(fens[i]);
    const lc = i < records.length ? legalMoveCount(fens[i]) : 0;
    evals.push({ ...ev, legalCount: lc });
  }

  const plies = [];
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const before = evals[i];
    const after = evals[i + 1];
    const sign = rec.color === 'w' ? 1 : -1;
    const cpl = Math.max(0, (before.rawCp - after.rawCp) * sign);
    const isBook = isBookMove(records, i, cpl, bookConfig);
    plies.push({
      ply: i,
      color: rec.color,
      san: rec.san,
      uci: rec.uci,
      beforeCp: before.rawCp,
      afterCp: after.rawCp,
      beforeMate: before.mate,
      afterMate: after.mate,
      bestMoveUci: before.bestMoveUci,
      isTop: Boolean(rec.uci && before.bestMoveUci && rec.uci === before.bestMoveUci),
      isBook: Boolean(isBook),
      legalCount: before.legalCount
    });
  }

  return {
    game_id: gameRec.game_id,
    bracket: gameRec.bracket,
    time_class: gameRec.time_class,
    rated: gameRec.rated,
    result: gameRec.result,
    white: gameRec.white,
    black: gameRec.black,
    ply_count: plies.length,
    plies
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  const bookConfig = CLASSIFICATION_PROFILES?.chesscom?.book || {
    theoryMaxPly: 12,
    theoryMaxCentipawnLoss: 35,
    useExtendedBook: true
  };

  if (opts.mode === 'official19-1pv') {
    const sf14 = JSON.parse(fs.readFileSync('/tmp/ml_eval/official19_sf14.json', 'utf8'));
    const fens = Object.keys(sf14.evals);
    const outPath = opts.out || '/tmp/ml_eval/official19_sf14_1pv.json';
    const existing = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : { depth: opts.depth, multipv: 1, evals: {} };
    const todo = fens.filter((f) => !existing.evals[f]);
    console.log(`[official19-1pv] total=${fens.length} remaining=${todo.length} workers=${opts.workers}`);
    const workers = Array.from({ length: opts.workers }, () => createWorker(opts.depth, 1));
    await Promise.all(workers.map((w) => w.ready));
    let cursor = 0;
    let done = 0;
    const t0 = Date.now();
    await Promise.all(workers.map(async (w) => {
      while (cursor < todo.length) {
        const fen = todo[cursor++];
        const ev = await w.evalFen(fen);
        existing.evals[fen] = ev;
        done += 1;
        if (done % 200 === 0 || done === todo.length) {
          console.log(`[official19-1pv] ${done}/${todo.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
        }
      }
      w.close();
    }));
    fs.writeFileSync(outPath, JSON.stringify(existing));
    console.log(`[official19-1pv] saved ${outPath}`);
    return;
  }

  // PubAPI stratified evaluation mode
  const selected = selectStratifiedGames(opts.input, opts.perBracket, opts.maxPlies);
  const doneIds = new Set();
  if (fs.existsSync(opts.out)) {
    for (const line of fs.readFileSync(opts.out, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { doneIds.add(JSON.parse(line).game_id); } catch {}
    }
  }
  let todo = selected.filter((g) => !doneIds.has(g.game_id));
  if (opts.limit > 0) todo = todo.slice(0, opts.limit);

  console.log(`[pubapi-sf${opts.depth}] selected=${selected.length} already_done=${doneIds.size} batch_todo=${todo.length} workers=${opts.workers}`);
  if (!todo.length) {
    console.log('[pubapi] nothing to do.');
    return;
  }

  const workers = Array.from({ length: opts.workers }, () => createWorker(opts.depth, opts.multipv));
  await Promise.all(workers.map((w) => w.ready));
  const outStream = fs.createWriteStream(opts.out, { flags: 'a' });

  let cursor = 0;
  let completed = 0;
  let totalFens = 0;
  const t0 = Date.now();

  await Promise.all(workers.map(async (w) => {
    while (cursor < todo.length) {
      const gameRec = todo[cursor++];
      try {
        const res = await evaluateGame(w, gameRec, bookConfig);
        if (res) {
          outStream.write(JSON.stringify(res) + '\n');
          totalFens += res.ply_count + 1;
        }
      } catch (err) {
        console.error(`[warn] failed game ${gameRec.game_id}: ${err.message}`);
      }
      completed += 1;
      if (completed % 15 === 0 || completed === todo.length) {
        const dt = (Date.now() - t0) / 1000;
        console.log(`[pubapi-sf${opts.depth}] ${completed}/${todo.length} games (${totalFens} FENs) in ${dt.toFixed(1)}s (${(totalFens / Math.max(0.1, dt)).toFixed(1)} FEN/s)`);
      }
    }
    w.close();
  }));

  await new Promise((resolve) => outStream.end(resolve));
  console.log(`[pubapi-sf${opts.depth}] batch done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
