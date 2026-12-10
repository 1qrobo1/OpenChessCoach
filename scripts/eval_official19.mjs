#!/usr/bin/env node
/**
 * Evaluates all 19 official Chess.com reference games directly from
 * public/assets/aistudio/1qschool1_Game_Review_Transcriptions_67893c04.md
 * at Stockfish 19 depth-14 MultiPV=3 AND depth-14 1-PV (fast mode),
 * extracting ground-truth official Accuracy, official Game Rating, Elo,
 * result, time class, book flags, and legal move counts.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { Chess } from 'chess.js';

const require = createRequire(import.meta.url);
const { replayPgn, isBookMove, CLASSIFICATION_PROFILES } = require('../packages/chess-core/src/index.js');

const SF_BIN = path.resolve('node_modules/stockfish/bin/stockfish-19-lite-single.js');
const OFFICIAL_MD = path.resolve('public/assets/aistudio/1qschool1_Game_Review_Transcriptions_67893c04.md');
const OUT_PATH = path.resolve('/tmp/ml_eval/official19_evals.json');

function parseOfficial19(mdPath) {
  const text = fs.readFileSync(mdPath, 'utf8');
  const games = [];
  // Parse summary table rows:
  // | 1 | 2026-09-16 | Pocketbug | 1199 | 1193 | Black | Loss, checkmated | 71.8 | 87.0 | 1200 | 1800 |
  const tableRows = new Map();
  for (const line of text.split('\n')) {
    const m = line.match(/^\|\s*(\d+)\s*\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(White|Black)\s*\|\s*([^|]+?)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/);
    if (!m) continue;
    const gameNum = Number(m[1]);
    const color1q = m[6] === 'White' ? 'w' : 'b';
    const oppElo = Number(m[4]);
    const q1Elo = Number(m[5]);
    const acc1q = Number(m[8]);
    const accOpp = Number(m[9]);
    const gr1q = Number(m[10]);
    const grOpp = Number(m[11]);
    tableRows.set(gameNum, {
      gameNum,
      date: m[2],
      opponent: m[3].trim(),
      color1q,
      resultText: m[7].trim(),
      whiteElo: color1q === 'w' ? q1Elo : oppElo,
      blackElo: color1q === 'b' ? q1Elo : oppElo,
      whiteOfficialAccuracy: color1q === 'w' ? acc1q : accOpp,
      blackOfficialAccuracy: color1q === 'b' ? acc1q : accOpp,
      whiteOfficialGameRating: color1q === 'w' ? gr1q : grOpp,
      blackOfficialGameRating: color1q === 'b' ? gr1q : grOpp
    });
  }

  // Split sections by ### Game N:
  const sections = text.split(/(?=^### Game \d+:)/m);
  for (const sec of sections) {
    const hm = sec.match(/^### Game (\d+):/);
    if (!hm) continue;
    const gameNum = Number(hm[1]);
    const meta = tableRows.get(gameNum);
    if (!meta) continue;
    const pgnStart = sec.indexOf('[Event "');
    if (pgnStart === -1) continue;
    let pgn = sec.slice(pgnStart);
    const fenceEnd = pgn.indexOf('\n```');
    if (fenceEnd !== -1) pgn = pgn.slice(0, fenceEnd);
    pgn = pgn.trim();
    const resMatch = pgn.match(/\[Result\s+"([^"]+)"\]/);
    const tcMatch = pgn.match(/\[TimeControl\s+"([^"]+)"\]/);
    const linkMatch = pgn.match(/\[Link\s+"([^"]+)"\]/);
    const idMatch = linkMatch ? linkMatch[1].match(/\/live\/(\d+)/) : null;
    games.push({
      ...meta,
      game_id: idMatch ? idMatch[1] : `official-${gameNum}`,
      result: resMatch ? resMatch[1] : '*',
      time_control: tcMatch ? tcMatch[1] : '600',
      time_class: 'rapid',
      pgn
    });
  }
  games.sort((a, b) => a.gameNum - b.gameNum);
  return games;
}

function terminalEval(fen) {
  try {
    const board = new Chess(fen);
    if (!board.isGameOver()) return null;
    if (board.isCheckmate()) {
      const whiteCp = board.turn() === 'w' ? -10000 : 10000;
      return { rawCp: whiteCp, mate: 0, bestMoveUci: '(none)' };
    }
    return { rawCp: 0, mate: null, bestMoveUci: '(none)' };
  } catch {
    return null;
  }
}

function legalMoveCount(fen) {
  try { return new Chess(fen).moves().length; } catch { return 20; }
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
        const r = readyResolve; readyResolve = null; r();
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
          : mate === 0 ? -10000 : mate > 0 ? Math.max(100, 10000 - mate * 100) : -Math.max(100, 10000 - Math.abs(mate) * 100);
        if (d >= bestLine.depth) {
          bestLine = { sideCp, mate, bestMoveUci: pvMatch ? pvMatch[1] : bestLine.bestMoveUci, depth: d };
        }
      } else if (line.startsWith('bestmove ') && searchResolve) {
        const bm = line.split(/\s+/)[1] || bestLine.bestMoveUci || '';
        const whiteCp = curTurn === 'w' ? bestLine.sideCp : -bestLine.sideCp;
        const mateWhite = bestLine.mate === null ? null : (curTurn === 'w' ? bestLine.mate : -bestLine.mate);
        const r = searchResolve; searchResolve = null;
        r({ rawCp: whiteCp, mate: mateWhite, bestMoveUci: bm !== '(none)' ? bm : (bestLine.bestMoveUci || ''), depth: bestLine.depth });
      }
    }
  });

  const ready = new Promise((resolve) => {
    readyResolve = resolve;
    proc.stdin.write(`uci\nsetoption name Hash value 32\nsetoption name MultiPV value ${multipv}\nisready\n`);
  });

  return {
    ready,
    newGame() { proc.stdin.write('ucinewgame\n'); },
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

async function evalAllGames(games, depth, multipv, workerCount) {
  const workers = Array.from({ length: workerCount }, () => createWorker(depth, multipv));
  await Promise.all(workers.map((w) => w.ready));
  const results = new Array(games.length);
  let cursor = 0;
  let done = 0;
  const t0 = Date.now();
  const bookConfig = CLASSIFICATION_PROFILES?.chesscom?.book || {
    theoryMaxPly: 12,
    theoryMaxCentipawnLoss: 35,
    useExtendedBook: true
  };

  await Promise.all(workers.map(async (w) => {
    while (cursor < games.length) {
      const idx = cursor++;
      const g = games[idx];
      const rep = replayPgn(g.pgn);
      const records = rep.records || [];
      w.newGame();
      const fens = [records[0].prevFen, ...records.map((r) => r.fen)];
      const evals = [];
      for (let i = 0; i < fens.length; i += 1) {
        const ev = await w.evalFen(fens[i]);
        const lc = i < records.length ? legalMoveCount(fens[i]) : 0;
        evals.push({ ...ev, legalCount: lc });
      }
      const plies = records.map((rec, i) => {
        const before = evals[i];
        const after = evals[i + 1];
        const sign = rec.color === 'w' ? 1 : -1;
        const cpl = Math.max(0, (before.rawCp - after.rawCp) * sign);
        return {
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
          isBook: Boolean(isBookMove(records, i, cpl, bookConfig)),
          legalCount: before.legalCount
        };
      });
      results[idx] = plies;
      done += 1;
      console.log(`[official19 mpv=${multipv}] ${done}/${games.length} (Game ${g.gameNum}, ${plies.length} plies, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    }
    w.close();
  }));
  return results;
}

async function main() {
  const games = parseOfficial19(OFFICIAL_MD);
  console.log(`Parsed ${games.length} official reference games.`);
  if (games.length !== 19) throw new Error(`Expected 19 official games, got ${games.length}`);

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  let out = fs.existsSync(OUT_PATH) ? JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')) : { depth: 14, games: [] };
  if (!out.games.length) {
    out.games = games.map((g) => ({
      gameNum: g.gameNum,
      game_id: g.game_id,
      date: g.date,
      opponent: g.opponent,
      color1q: g.color1q,
      result: g.result,
      time_class: g.time_class,
      time_control: g.time_control,
      white: { rating: g.whiteElo, accuracy: g.whiteOfficialAccuracy, gameRating: g.whiteOfficialGameRating },
      black: { rating: g.blackElo, accuracy: g.blackOfficialAccuracy, gameRating: g.blackOfficialGameRating },
      plies_mpv3: null,
      plies_1pv: null
    }));
  }

  const mode = process.argv[2] || 'both';
  if (mode === '1pv' || mode === 'both') {
    const res1 = await evalAllGames(games, 14, 1, 3);
    for (let i = 0; i < games.length; i += 1) out.games[i].plies_1pv = res1[i];
    fs.writeFileSync(OUT_PATH, JSON.stringify(out));
    console.log('Saved 1-PV results to', OUT_PATH);
  }
  if (mode === 'mpv3' || mode === 'both') {
    const res3 = await evalAllGames(games, 14, 3, 3);
    for (let i = 0; i < games.length; i += 1) out.games[i].plies_mpv3 = res3[i];
    fs.writeFileSync(OUT_PATH, JSON.stringify(out));
    console.log('Saved MultiPV=3 results to', OUT_PATH);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
