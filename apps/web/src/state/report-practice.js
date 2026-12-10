// Handoff for "practice this report-card position".
//
// The Report card holds dataset evidence; the training page drills candidates.
// This module is the seam between them and it validates before anything is
// offered: a position is only drillable when the stored FEN loads, the stored
// side to move matches the player who moved, and the stored engine
// recommendation is legal in that position. Nothing is invented, and no engine
// is started here — chess.js is a rules check, not an evaluation.
//
// The queue is session state (a module variable), the same pattern the coach
// handoff uses. It is peeked, not consumed, so returning to the training page
// resumes the same set; starting a new handoff replaces it.
import { Chess } from 'chess.js';

const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const DEFAULT_QUEUE_LIMIT = 12;

let queue = [];

export function setReportPracticeQueue(positions) {
  queue = (Array.isArray(positions) ? positions : []).filter(Boolean);
}

export function peekReportPracticeQueue() {
  return queue;
}

export function clearReportPracticeQueue() {
  queue = [];
}

// Build a training candidate from one evidence row, or explain why it cannot be
// drilled. The returned object matches the shape the training page already
// grades (prevFen, answerUci, san, colour, puzzleKey).
export function buildReportPracticeCandidate(item) {
  if (!item || typeof item !== 'object') return { ok: false, reason: 'No position was supplied.' };
  const fen = String(item.fen || '').trim();
  if (!fen) return { ok: false, reason: 'This position has no stored FEN.' };
  const answerUci = String(item.engineBestMove || '').trim().toLowerCase();
  if (!UCI_PATTERN.test(answerUci)) {
    return { ok: false, reason: 'No stored engine recommendation for this move, so the drill could not be graded.' };
  }

  let position;
  try {
    position = new Chess(fen);
  } catch (_error) {
    return { ok: false, reason: 'The stored FEN is not a legal position.' };
  }
  const turn = position.turn();
  if (item.playerColor && item.playerColor !== turn) {
    return { ok: false, reason: 'The stored side to move does not match the player who moved here.' };
  }

  let move = null;
  try {
    move = position.move({
      from: answerUci.slice(0, 2),
      to: answerUci.slice(2, 4),
      ...(answerUci[4] ? { promotion: answerUci[4] } : {})
    });
  } catch (_error) {
    move = null;
  }
  if (!move) {
    return { ok: false, reason: 'The stored recommendation is not legal in this position, so the drill would be wrong.' };
  }

  const ply = Number(item.ply) || 0;
  const moveNumber = Number(item.moveNumber) || Math.ceil(ply / 2) || 1;
  const gameKey = String(item.gameKey || '');
  return {
    ok: true,
    candidate: {
      ply,
      moveNumber,
      color: turn,
      san: item.san || '',
      prevFen: fen,
      answerUci,
      // `classification.bestMove` stays empty on purpose: grading compares the
      // played move with the stored UCI, and the SAN label is derived from that
      // same stored move by the training page.
      classification: { type: item.classification || 'tactic', bestMoveUci: answerUci, winDrop: item.winPctLoss ?? null },
      source: `Report card · ${item.opponent ? `vs ${item.opponent}` : 'collected game'}${item.date ? ` · ${item.date}` : ''}`,
      sourceId: gameKey,
      sourceKey: gameKey,
      puzzleKey: `report-${gameKey}-${ply}`,
      provenance: {
        gameKey,
        opponent: item.opponent || '',
        date: item.date || null,
        timeControl: item.timeControl || null,
        playerColor: turn,
        ply,
        moveNumber,
        playedSan: item.san || '',
        bestMoveUci: answerUci,
        winPctLoss: item.winPctLoss ?? null
      }
    }
  };
}

// Build a session queue from a dimension's evidence, with the clicked position
// first. Items that fail validation are counted, never silently dropped as if
// they had worked.
export function buildReportPracticeQueue(items, { preferredKey = null, limit = DEFAULT_QUEUE_LIMIT, dimensionId = null } = {}) {
  const positions = [];
  const rejected = [];
  const seen = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    const result = buildReportPracticeCandidate(item);
    if (!result.ok) {
      rejected.push({ gameKey: item?.gameKey || null, ply: item?.ply ?? null, reason: result.reason });
      continue;
    }
    if (seen.has(result.candidate.puzzleKey)) continue;
    seen.add(result.candidate.puzzleKey);
    // Provenance travels with the candidate so a recorded attempt can say which
    // report dimension surfaced it.
    if (dimensionId) result.candidate.dimensionId = dimensionId;
    positions.push(result.candidate);
  }
  if (preferredKey) {
    positions.sort((left, right) => (left.puzzleKey === preferredKey ? -1 : right.puzzleKey === preferredKey ? 1 : 0));
  }
  return {
    positions: positions.slice(0, limit),
    rejected,
    ok: positions.length > 0,
    reason: positions.length ? null : rejected[0]?.reason || 'No drillable positions were found.'
  };
}

export { UCI_PATTERN };
