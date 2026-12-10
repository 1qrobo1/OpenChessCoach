// Pure adaptive sparring bot model (base ratings 400-2000).
// Handles per-bot persistent Elo progression across games plus bounded,
// eval-hidden in-game strength adaptation (zero Math.random).

export const ADAPTIVE_BOTS_STORAGE_KEY = 'openchesscoach.adaptiveBots';
export const ADAPTIVE_ELO_MIN = 400;
export const ADAPTIVE_ELO_MAX = 2200;

export const ADAPTIVE_BOT_PERSONAS = Object.freeze([
  Object.freeze({
    id: 'adapt-400',
    name: 'Spark',
    subtitle: 'Adaptive Novice',
    family: 'Adaptive Maia',
    elo: 400,
    baseElo: 400,
    adaptive: true,
    tagline: 'Starts at 400 and mirrors your pace—giving room when you stumble and sharpening when you surge.',
    chat: Object.freeze({
      opening: [
        'Starting relaxed—let us find your rhythm together.',
        'Getting my pieces into the game and matching your tempo.',
        'Easy opening flow. Show me how fast you want to play.'
      ],
      capture: [
        'Interesting trade—adjusting my plan around the open squares.',
        'Taking that piece to keep the game lively.',
        'Okay, material is moving—let us see how you follow up.'
      ],
      check: [
        'Check! Testing how quickly you find cover.',
        'A quick check to keep you alert.'
      ],
      castle: [
        'King tucked away—now we can play a real middlegame.',
        'Securing my king before matching your next idea.'
      ],
      promotion: [
        'That pawn made it all the way—time to convert.'
      ],
      quiet: [
        'Matching your pace and building slowly.',
        'Keeping the position playable so we both have ideas.',
        'Testing a simple plan—your turn.',
        'Staying flexible and reading how you play.'
      ],
      tilt: [
        'You are playing well—I am dialing up my focus.',
        'Nice pressure! Stepping up a gear to keep it close.',
        'Strong play from you—time for me to sharpen up.'
      ],
      adaptUp: [
        'You are handling this smoothly—raising my level a notch.',
        'Strong stretch from you. Turning the dial up slightly.'
      ],
      adaptDown: [
        'Keeping the board open so you have counterplay to fight back.',
        'Leaving you room to untangle—look for an active move.'
      ],
      botMate: 'Checkmate! I will dial things slightly softer next round so you can strike back.',
      playerMate: 'Checkmate—great win! I am bumping my rating up for the rematch.',
      draw: 'Hard-fought draw—we are well matched at this level.',
      resigned: 'Good game! Adjusting my strength for the next round whenever you are ready.'
    })
  }),
  Object.freeze({
    id: 'adapt-800',
    name: 'Scout',
    subtitle: 'Adaptive Climber',
    family: 'Adaptive Maia',
    elo: 800,
    baseElo: 800,
    adaptive: true,
    tagline: 'Base 800 adaptive rival—watches for hanging pieces and scales tactical sharpness to your form.',
    chat: Object.freeze({
      opening: [
        'Solid start—let us see what kind of game you want.',
        'Developing cleanly and calibrating to your opening choices.',
        'Center first, then we see who takes the initiative.'
      ],
      capture: [
        'Swapping pieces to test how you handle the new structure.',
        'That trade opens a file—let us see who uses it better.',
        'Picking up the offer and keeping pressure on.'
      ],
      check: [
        'Check—checking how well your king is guarded.',
        'Forcing your king to respond with tempo.'
      ],
      castle: [
        'King safe. Ready to match whatever pace you set.',
        'Castled up and bringing the rooks online.'
      ],
      promotion: [
        'Passed pawn promoted—let us see if you have a trick left.'
      ],
      quiet: [
        'Probing for weak squares and pacing the game.',
        'Steady developing move—over to you.',
        'Keeping everything connected before committing.',
        'Waiting to see whether you push or consolidate.'
      ],
      tilt: [
        'Sharp sequence from you—tightening up my defense.',
        'You found real pressure there. Raising my intensity.',
        'Good calculation—I need to play cleaner to stay in this.'
      ],
      adaptUp: [
        'You are cruising—stepping up my tactical vigilance.',
        'Nice accuracy so far. Time to raise the bar a bit.'
      ],
      adaptDown: [
        'Leaving a few tactical doors ajar—see if you can seize them.',
        'Easing the clamp slightly—there is still active play here.'
      ],
      botMate: 'Checkmate—tuning down slightly for our next sparring round.',
      playerMate: 'Clean checkmate! Stepping my rating up to meet you next game.',
      draw: 'A balanced draw—this rating band feels right on target.',
      resigned: 'Good sparring session. My rating adjusted—ready for another?'
    })
  }),
  Object.freeze({
    id: 'adapt-1200',
    name: 'Tempo',
    subtitle: 'Adaptive Club',
    family: 'Adaptive Maia',
    elo: 1200,
    baseElo: 1200,
    adaptive: true,
    tagline: 'Base 1200 club sparring partner—adjusts positional and tactical pressure smoothly move by move.',
    chat: Object.freeze({
      opening: [
        'Natural club setup—let us see how cleanly we navigate the middlegame.',
        'Fighting for central squares and matching your pace.',
        'Clean opening play. Ready for the first real tension.'
      ],
      capture: [
        'Clarifying the center—your turn to reshape the pieces.',
        'That exchange changes the pawn structure right on cue.',
        'Accepting the trade and fighting for the open lines.'
      ],
      check: [
        'Check—testing your defensive coordination.',
        'A timely check to contest the initiative.'
      ],
      castle: [
        'King tucked away and rooks ready for the center.',
        'Completed development—now the real fight begins.'
      ],
      promotion: [
        'Passed pawn converted—time to close it out.'
      ],
      quiet: [
        'Improving my piece placement and tracking your plan.',
        'Holding the tension—let us see where you break first.',
        'Practical club move. Over to you.',
        'Building pressure quietly while staying flexible.'
      ],
      tilt: [
        'You are outplaying me in this stretch—shifting into a higher gear.',
        'Strong initiative from you. Time to defend accurately.',
        'Impressive play—I am stepping up my calculation.'
      ],
      adaptUp: [
        'You are dictating the flow—dialing my strength higher.',
        'Sharp form today. Raising my level to keep pushing you.'
      ],
      adaptDown: [
        'Keeping the position rich—look for counterplay on the wings.',
        'Giving the position some breathing room—fight back actively.'
      ],
      botMate: 'Checkmate—easing my rating slightly so the next match stays close.',
      playerMate: 'Well-earned checkmate! Climbing higher for our next game.',
      draw: 'Solid draw—great test of equal strength.',
      resigned: 'Good match. I updated my adaptive rating for the rematch.'
    })
  }),
  Object.freeze({
    id: 'adapt-1600',
    name: 'Vanguard',
    subtitle: 'Adaptive Rival',
    family: 'Adaptive Maia',
    elo: 1600,
    baseElo: 1600,
    adaptive: true,
    tagline: 'Base 1600 tournament rival—pressures inaccuracies and escalates when you hold your own.',
    chat: Object.freeze({
      opening: [
        'Principled opening—let us see how deeply you know this structure.',
        'Claiming space and testing your setup.',
        'Balanced start; the real questions arrive in the middlegame.'
      ],
      capture: [
        'A well-timed exchange to contest key squares.',
        'Transforming the structure before you consolidate.',
        'Removing an active piece and pressing the initiative.'
      ],
      check: [
        'Check—disrupting your piece harmony.',
        'Keeping the forcing momentum alive.'
      ],
      castle: [
        'King secured; now the rooks aim for the open files.',
        'Castled and ready to push for an edge.'
      ],
      promotion: [
        'Converted the passed pawn cleanly.'
      ],
      quiet: [
        'Prophylaxis first, then looking for the structural break.',
        'Quietly tightening the screws—your reply.',
        'Contesting every key square before opening the center.',
        'Maintaining flexibility across both flanks.'
      ],
      tilt: [
        'Tough resource—time to sharpen my play considerably.',
        'You have real momentum here; stepping up to match it.',
        'Well played—raising my game to contest this.'
      ],
      adaptUp: [
        'You are matching tournament precision—pushing my level higher.',
        'Strong stretch—increasing pressure to test your technique.'
      ],
      adaptDown: [
        'Complex position still—there are real counter-chances on the board.',
        'Keeping practical complications alive—stay alert for tactics.'
      ],
      botMate: 'Checkmate—nudging my rating down slightly for a closer rematch.',
      playerMate: 'Decisive checkmate! Stepping my adaptive rating up for round two.',
      draw: 'Accurate draw—both sides held their ground.',
      resigned: 'Good test. Rating updated—jump back in whenever you want.'
    })
  }),
  Object.freeze({
    id: 'adapt-2000',
    name: 'Apex',
    subtitle: 'Adaptive Master',
    family: 'Adaptive Maia',
    elo: 2000,
    baseElo: 2000,
    adaptive: true,
    tagline: 'Base 2000 adaptive master—starts sharp and calibrates relentlessly to your strongest play.',
    chat: Object.freeze({
      opening: [
        'Measured, ambitious opening—every tempo counts here.',
        'Contesting the center with full flexibility.',
        'Subtle opening battle; let us see where the imbalance emerges.'
      ],
      capture: [
        'Clarifying the position at the exact moment it favors my structure.',
        'Calculated trade—shifting toward an active middlegame.',
        'Removing a key defender to open new diagonals.'
      ],
      check: [
        'Forcing check—narrowing your defensive options.',
        'Check—keeping maximum tension on your king.'
      ],
      castle: [
        'King safe; pieces coordinated for the long game.',
        'Securing the king before launching the central break.'
      ],
      promotion: [
        'Clean endgame conversion.'
      ],
      quiet: [
        'Small positional gains accumulate quickly here.',
        'Tightening the grip without rushing the break.',
        'Patience and prophylaxis—over to you.',
        'Quiet move, concrete threat underneath.'
      ],
      tilt: [
        'Impressive precision—shifting straight into peak calculation.',
        'You found the sharpest plan. Answering at full strength.',
        'Strong fight—raising my level to match your accuracy.'
      ],
      adaptUp: [
        'Master-class resistance—turning my strength up further.',
        'You are holding every threat—pushing closer to full strength.'
      ],
      adaptDown: [
        'Leaving tactical imbalance on the board—look for active counterplay.',
        'Still plenty of play left—stay resourceful.'
      ],
      botMate: 'Checkmate—calibrating slightly lower so the next fight stays razor-close.',
      playerMate: 'Superb checkmate! Pushing my adaptive rating even higher next round.',
      draw: 'High-level draw—clean technique from both sides.',
      resigned: 'Strong session. Adaptive rating updated for the next match.'
    })
  })
]);

export function clampAdaptiveElo(elo, fallback = 1200) {
  const n = Number(elo);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(ADAPTIVE_ELO_MIN, Math.min(ADAPTIVE_ELO_MAX, Math.round(n)));
}

export function depthForAdaptiveElo(elo) {
  const clamped = clampAdaptiveElo(elo, 1200);
  if (clamped <= 650) return 6;
  if (clamped <= 1150) return 8;
  if (clamped <= 1550) return 10;
  if (clamped <= 1900) return 11;
  return 12;
}

export function defaultAdaptiveRecord(baseElo) {
  const base = clampAdaptiveElo(baseElo, 1200);
  return {
    baseElo: base,
    currentElo: base,
    games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    streak: 0
  };
}

function getDefaultStorage() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch (_error) {
    return null;
  }
}

export function readAdaptiveRatings(storage = getDefaultStorage()) {
  const initial = {};
  for (const bot of ADAPTIVE_BOT_PERSONAS) {
    initial[bot.id] = defaultAdaptiveRecord(bot.baseElo);
  }
  if (!storage) return initial;
  try {
    const raw = JSON.parse(storage.getItem(ADAPTIVE_BOTS_STORAGE_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return initial;
    for (const bot of ADAPTIVE_BOT_PERSONAS) {
      const saved = raw[bot.id];
      if (!saved || typeof saved !== 'object') continue;
      initial[bot.id] = {
        baseElo: bot.baseElo,
        currentElo: clampAdaptiveElo(saved.currentElo, bot.baseElo),
        games: Math.max(0, Math.trunc(Number(saved.games) || 0)),
        wins: Math.max(0, Math.trunc(Number(saved.wins) || 0)),
        losses: Math.max(0, Math.trunc(Number(saved.losses) || 0)),
        draws: Math.max(0, Math.trunc(Number(saved.draws) || 0)),
        streak: Math.max(-10, Math.min(10, Math.trunc(Number(saved.streak) || 0)))
      };
    }
  } catch (_error) {
    return initial;
  }
  return initial;
}

export function saveAdaptiveRatings(ratings, storage = getDefaultStorage()) {
  if (!storage) return ratings;
  try {
    storage.setItem(ADAPTIVE_BOTS_STORAGE_KEY, JSON.stringify(ratings));
  } catch (_error) {
    // Keep ratings active in memory for this session.
  }
  return ratings;
}

/**
 * Updates an adaptive bot's persistent rating after a completed game.
 * `outcome` is from the player's perspective: 'win' | 'loss' | 'draw'.
 * Player win -> bot climbs; player loss -> bot eases down; draw -> mild nudge toward equilibrium.
 */
export function recordAdaptiveGameResult(record, { outcome, plyCount = 0 } = {}) {
  const safe = record ? { ...defaultAdaptiveRecord(record.baseElo), ...record } : defaultAdaptiveRecord(1200);
  const plies = Math.max(0, Math.trunc(Number(plyCount) || 0));
  const quickGameScale = plies < 10 ? 0.65 : 1;
  let nextStreak = safe.streak;
  let delta = 0;

  if (outcome === 'win') {
    nextStreak = safe.streak >= 0 ? Math.min(10, safe.streak + 1) : 1;
    const streakBonus = Math.min(36, (nextStreak - 1) * 14);
    delta = Math.round((48 + streakBonus) * quickGameScale);
  } else if (outcome === 'loss') {
    nextStreak = safe.streak <= 0 ? Math.max(-10, safe.streak - 1) : -1;
    const streakRelief = Math.min(36, (Math.abs(nextStreak) - 1) * 14);
    delta = -Math.round((44 + streakRelief) * quickGameScale);
  } else if (outcome === 'draw') {
    nextStreak = 0;
    // Mild nudge toward base if drifted far, otherwise +4 reward for holding an adaptive bot
    delta = safe.currentElo > safe.baseElo + 40 ? -6 : 6;
  } else {
    return { record: safe, delta: 0 };
  }

  const nextElo = clampAdaptiveElo(safe.currentElo + delta, safe.baseElo);
  const actualDelta = nextElo - safe.currentElo;

  return {
    delta: actualDelta,
    record: {
      baseElo: safe.baseElo,
      currentElo: nextElo,
      games: safe.games + 1,
      wins: safe.wins + (outcome === 'win' ? 1 : 0),
      losses: safe.losses + (outcome === 'loss' ? 1 : 0),
      draws: safe.draws + (outcome === 'draw' ? 1 : 0),
      streak: nextStreak
    }
  };
}

/**
 * Pure in-game adaptive shift calculator.
 * Uses a damped EMA of the bot's internal position score (never exposed to the UI)
 * so the bot steps up smoothly when the player outplays it and gives fighting room
 * when the player falls behind.
 */
export function stepAdaptiveInGameState(prevState, {
  currentElo = 1200,
  botScoreCp = 0,
  ply = 0
} = {}) {
  const base = clampAdaptiveElo(currentElo, 1200);
  const prevEma = Number(prevState?.emaCp) || 0;
  const clampedScore = Math.max(-900, Math.min(900, Number(botScoreCp) || 0));
  const emaCp = ply <= 2 ? clampedScore * 0.35 : prevEma * 0.58 + clampedScore * 0.42;

  // Negative botScoreCp => player is ahead => bot steps UP (positive liveDelta)
  // Positive botScoreCp => bot is ahead => bot eases DOWN (negative liveDelta)
  let rawDelta = 0;
  if (emaCp < -90) {
    rawDelta = Math.min(240, Math.round((Math.abs(emaCp) - 90) * 0.48));
  } else if (emaCp > 140) {
    rawDelta = -Math.min(220, Math.round((emaCp - 140) * 0.42));
  }

  // Smooth step per move so strength shifts feel natural rather than abrupt
  const prevDelta = Number(prevState?.liveDelta) || 0;
  const maxStep = 65;
  const liveDelta = Math.max(
    -220,
    Math.min(240, prevDelta + Math.max(-maxStep, Math.min(maxStep, rawDelta - prevDelta)))
  );

  const effectiveElo = clampAdaptiveElo(base + liveDelta, base);
  const gear = liveDelta >= 45 ? 'up' : liveDelta <= -45 ? 'down' : 'steady';

  return {
    emaCp: Math.round(emaCp),
    liveDelta,
    effectiveElo,
    gear
  };
}
