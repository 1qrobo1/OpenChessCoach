const { Chess } = require('chess.js');

const PERSONAS = Object.freeze({
  beginner: Object.freeze({
    id: 'beginner',
    name: 'Curious Beginner',
    style: 'learning and adventurous',
    depth: 5,
    candidateDepth: 3,
    variationCp: 140,
    mistakeChance: 0.28,
    maxMistakeLossCp: 450
  }),
  club: Object.freeze({
    id: 'club',
    name: 'Club Player',
    style: 'practical and resourceful',
    depth: 8,
    candidateDepth: 4,
    variationCp: 75,
    mistakeChance: 0.12,
    maxMistakeLossCp: 280
  }),
  expert: Object.freeze({
    id: 'expert',
    name: 'Expert',
    style: 'precise and patient',
    depth: 11,
    candidateDepth: 4,
    variationCp: 30,
    mistakeChance: 0.04,
    maxMistakeLossCp: 140
  }),
  kid: Object.freeze({ id: 'kid', name: 'The Kid', style: 'curious and still learning', depth: 3, candidateDepth: 2, variationCp: 180, mistakeChance: 0.24, maxMistakeLossCp: 500 }),
  looter: Object.freeze({ id: 'looter', name: 'The Looter', style: 'material-minded and practical', depth: 5, candidateDepth: 4, variationCp: 35, mistakeChance: 0.03, maxMistakeLossCp: 130 }),
  fan: Object.freeze({ id: 'fan', name: 'The Fan', style: 'well-read and steady', depth: 8, candidateDepth: 4, variationCp: 22, mistakeChance: 0.025, maxMistakeLossCp: 100 }),
  captain: Object.freeze({ id: 'captain', name: 'The Captain', style: 'patient and tactical', depth: 10, candidateDepth: 5, variationCp: 15, mistakeChance: 0.015, maxMistakeLossCp: 70 }),
  ghost: Object.freeze({ id: 'ghost', name: 'The Ghost Captain', style: 'quiet and highly precise', depth: 12, candidateDepth: 5, variationCp: 8, mistakeChance: 0.01, maxMistakeLossCp: 40 })
});

class BotRequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'BotRequestError';
    this.status = status;
  }
}

function randomUnit(random) {
  const value = Number(random());
  return Number.isFinite(value) ? Math.max(0, Math.min(0.999999999, value)) : 0;
}

function chooseCandidate(candidates, personaId, random = Math.random, tilt = 0) {
  if (!Object.hasOwn(PERSONAS, personaId)) throw new BotRequestError('Unknown personaId');
  const persona = PERSONAS[personaId];
  if (!Array.isArray(candidates) || candidates.length === 0) throw new Error('No evaluated legal moves');

  const bestScore = Math.max(...candidates.map((candidate) => candidate.scoreCp));
  const scored = candidates.map((candidate) => ({
    ...candidate,
    lossCp: Math.max(0, bestScore - candidate.scoreCp)
  }));
  const tiltLevel = Math.max(0, Math.min(5, Number(tilt) || 0));
  const controlledMistake = randomUnit(random) < Math.min(0.4, persona.mistakeChance + tiltLevel * 0.02);
  const lossLimit = controlledMistake ? persona.maxMistakeLossCp : persona.variationCp;
  const eligible = scored.filter((candidate) => candidate.lossCp <= lossLimit);
  const weights = eligible.map((candidate) => Math.exp(-candidate.lossCp / Math.max(1, persona.variationCp)));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let target = randomUnit(random) * totalWeight;

  for (let index = 0; index < eligible.length; index += 1) {
    target -= weights[index];
    if (target <= 0) return { candidate: eligible[index], controlledMistake };
  }
  return { candidate: eligible[eligible.length - 1], controlledMistake };
}

function toUci(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

function getDialogue(persona, move) {
  if (move.san.includes('#')) return 'That should be mate; let’s see if I spotted it in time.';
  if (move.san.includes('+')) return 'I found a check—let’s see how you handle it.';
  if (move.flags.includes('k') || move.flags.includes('q')) return 'I’m getting my king to safety and bringing a rook into play.';
  if (move.captured) return 'I’ll take that piece; now the position gets interesting.';
  if (persona.id === 'beginner' || persona.id === 'kid') return 'I have a plan for this position. Let’s see how it goes.';
  if (persona.id === 'expert' || persona.id === 'captain' || persona.id === 'ghost') return 'I’ll keep improving my position and watch for your reply.';
  return 'That feels like a practical move. Your turn.';
}

async function selectBotMove(fen, personaId, analyze, options = {}) {
  if (typeof fen !== 'string' || !fen.trim() || fen.length > 200) throw new BotRequestError('fen must be a valid FEN string');
  if (!Object.hasOwn(PERSONAS, personaId)) throw new BotRequestError('Unknown personaId');
  const persona = PERSONAS[personaId];
  if (typeof analyze !== 'function') throw new TypeError('An analysis function is required');

  let game;
  try {
    game = new Chess(fen);
  } catch {
    throw new BotRequestError('Invalid FEN');
  }
  if (game.isGameOver()) throw new BotRequestError('No legal moves in this position', 409);

  const root = await analyze(game.fen(), persona.depth);
  const rootBest = root?.bestMoveUci || root?.bestMove;
  const legalMoves = game.moves({ verbose: true });
  const bestMove = legalMoves.find((move) => toUci(move) === rootBest);
  if (!bestMove) throw new Error('Engine returned no legal move');

  const random = options.random || Math.random;
  const alternatives = legalMoves.filter((move) => toUci(move) !== rootBest);
  for (let index = alternatives.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(randomUnit(random) * (index + 1));
    [alternatives[index], alternatives[swapIndex]] = [alternatives[swapIndex], alternatives[index]];
  }
  const candidates = [bestMove, ...alternatives.slice(0, 2)];
  const mover = game.turn();
  const evaluated = [];

  for (const move of candidates) {
    const after = new Chess(game.fen());
    after.move({ from: move.from, to: move.to, promotion: move.promotion });
    const evaluation = await analyze(after.fen(), persona.candidateDepth);
    const rawCp = Number(evaluation?.rawCp);
    if (!Number.isFinite(rawCp)) throw new Error('Engine returned an invalid evaluation');
    evaluated.push({ move, uci: toUci(move), scoreCp: mover === 'w' ? rawCp : -rawCp });
  }

  const selection = chooseCandidate(evaluated, personaId, random, options.tilt);
  const played = new Chess(game.fen()).move({
    from: selection.candidate.move.from,
    to: selection.candidate.move.to,
    promotion: selection.candidate.move.promotion
  });
  const resultingGame = new Chess(game.fen());
  resultingGame.move({ from: played.from, to: played.to, promotion: played.promotion });
  const dialogue = getDialogue(persona, played);

  return {
    persona: { id: persona.id, name: persona.name, style: persona.style },
    move: { uci: toUci(played), san: played.san, from: played.from, to: played.to, ...(played.promotion ? { promotion: played.promotion } : {}) },
    fen: resultingGame.fen(),
    rawCp: root.rawCp,
    score: root.score,
    bestMove: bestMove.san,
    imperfect: selection.candidate.uci !== rootBest,
    dialogue,
    context: `A ${persona.style} move selected from ${evaluated.length} evaluated legal options.`
  };
}

module.exports = { PERSONAS, BotRequestError, chooseCandidate, selectBotMove };
