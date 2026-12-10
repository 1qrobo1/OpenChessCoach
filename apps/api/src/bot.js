const { Chess } = require('chess.js');
const { selectMaiaBotMove } = require('@openchesscoach/core');

const PERSONAS = Object.freeze({
  beginner: Object.freeze({
    id: 'beginner',
    name: 'Maia 600',
    style: 'learning and adventurous',
    elo: 600,
    depth: 6,
    candidateDepth: 3,
    variationCp: 140,
    mistakeChance: 0.28,
    maxMistakeLossCp: 450
  }),
  club: Object.freeze({
    id: 'club',
    name: 'Maia 1300',
    style: 'practical and resourceful',
    elo: 1300,
    depth: 8,
    candidateDepth: 4,
    variationCp: 75,
    mistakeChance: 0.12,
    maxMistakeLossCp: 280
  }),
  expert: Object.freeze({
    id: 'expert',
    name: 'Maia 1900',
    style: 'precise and patient',
    elo: 1900,
    depth: 11,
    candidateDepth: 4,
    variationCp: 30,
    mistakeChance: 0.04,
    maxMistakeLossCp: 140
  }),
  kid: Object.freeze({ id: 'kid', name: 'Maia 400', style: 'curious and still learning', elo: 400, depth: 6, candidateDepth: 2, variationCp: 180, mistakeChance: 0.24, maxMistakeLossCp: 500 }),
  looter: Object.freeze({ id: 'looter', name: 'Maia 1100', style: 'material-minded and practical', elo: 1100, depth: 8, candidateDepth: 4, variationCp: 35, mistakeChance: 0.03, maxMistakeLossCp: 130 }),
  fan: Object.freeze({ id: 'fan', name: 'Maia 1500', style: 'well-read and steady', elo: 1500, depth: 10, candidateDepth: 4, variationCp: 22, mistakeChance: 0.025, maxMistakeLossCp: 100 }),
  captain: Object.freeze({ id: 'captain', name: 'Maia 1900', style: 'patient and tactical', elo: 1900, depth: 11, candidateDepth: 5, variationCp: 15, mistakeChance: 0.015, maxMistakeLossCp: 70 }),
  ghost: Object.freeze({ id: 'ghost', name: 'Maia 2200', style: 'quiet and highly precise', elo: 2200, depth: 12, candidateDepth: 5, variationCp: 8, mistakeChance: 0.01, maxMistakeLossCp: 40 }),
  'adapt-400': Object.freeze({ id: 'adapt-400', name: 'Spark', style: 'adaptive novice', elo: 400, adaptive: true, depth: 6, candidateDepth: 2, variationCp: 165, mistakeChance: 0.22, maxMistakeLossCp: 450 }),
  'adapt-800': Object.freeze({ id: 'adapt-800', name: 'Scout', style: 'adaptive climber', elo: 800, adaptive: true, depth: 8, candidateDepth: 3, variationCp: 105, mistakeChance: 0.14, maxMistakeLossCp: 320 }),
  'adapt-1200': Object.freeze({ id: 'adapt-1200', name: 'Tempo', style: 'adaptive club', elo: 1200, adaptive: true, depth: 10, candidateDepth: 4, variationCp: 55, mistakeChance: 0.06, maxMistakeLossCp: 180 }),
  'adapt-1600': Object.freeze({ id: 'adapt-1600', name: 'Vanguard', style: 'adaptive rival', elo: 1600, adaptive: true, depth: 11, candidateDepth: 4, variationCp: 24, mistakeChance: 0.025, maxMistakeLossCp: 100 }),
  'adapt-2000': Object.freeze({ id: 'adapt-2000', name: 'Apex', style: 'adaptive master', elo: 2000, adaptive: true, depth: 12, candidateDepth: 5, variationCp: 12, mistakeChance: 0.012, maxMistakeLossCp: 55 })
});

function depthForTargetElo(elo, fallbackDepth) {
  if (!Number.isFinite(elo)) return fallbackDepth;
  if (elo <= 650) return 6;
  if (elo <= 1150) return 8;
  if (elo <= 1550) return 10;
  if (elo <= 1900) return 11;
  return 12;
}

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

  const requestedElo = Number(options.targetElo);
  const effectiveElo = persona.adaptive && Number.isFinite(requestedElo)
    ? Math.max(400, Math.min(2200, Math.round(requestedElo)))
    : (persona.elo || 1500);
  const searchDepth = persona.adaptive ? depthForTargetElo(effectiveElo, persona.depth) : persona.depth;

  const root = await analyze(game.fen(), searchDepth);
  const engineLines = Array.isArray(root?.alternatives) && root.alternatives.length
    ? root.alternatives
    : (root?.bestMoveUci || root?.bestMove
        ? [{ bestMoveUci: root.bestMoveUci || root.bestMove, rawCp: root.rawCp, pv: root.pv }]
        : []);
  const maiaChoice = selectMaiaBotMove({
    fen: game.fen(),
    targetElo: effectiveElo,
    engineLines,
    explorerMoves: Array.isArray(options.explorerMoves) ? options.explorerMoves : [],
    tilt: options.tilt || 0,
    ...(typeof options.random === 'function' ? { random: options.random } : {})
  });
  if (!maiaChoice?.move) throw new Error('Maia bot returned no legal move');

  const resultingGame = new Chess(game.fen());
  const played = resultingGame.move({
    from: maiaChoice.move.from,
    to: maiaChoice.move.to,
    ...(maiaChoice.move.promotion ? { promotion: maiaChoice.move.promotion } : {})
  });
  if (!played) throw new Error('Maia bot selected an illegal move');
  const dialogue = getDialogue(persona, played);

  return {
    persona: { id: persona.id, name: persona.name, style: persona.style, elo: effectiveElo, adaptive: Boolean(persona.adaptive) },
    move: {
      uci: toUci(played),
      san: played.san,
      from: played.from,
      to: played.to,
      ...(played.promotion ? { promotion: played.promotion } : {}),
      ...(played.captured ? { captured: played.captured } : {})
    },
    fen: resultingGame.fen(),
    rawCp: root?.rawCp ?? 0,
    maiaElo: maiaChoice.elo,
    maiaSource: maiaChoice.source,
    probability: maiaChoice.probability,
    dialogue
  };
}

module.exports = { PERSONAS, BotRequestError, chooseCandidate, selectBotMove };
