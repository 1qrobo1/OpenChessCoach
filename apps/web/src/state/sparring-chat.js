// Deterministic Maia sparring personas and event-driven bot chat.
// Every chat output is a pure function of persona + move event + ply + tilt
// (zero Math.random, zero live eval scores, zero SAN move spoilers).

import { ADAPTIVE_BOT_PERSONAS } from './sparring-adaptive.js';

export { ADAPTIVE_BOT_PERSONAS };

export const BOT_PERSONAS = Object.freeze([
  Object.freeze({
    id: 'kid',
    name: 'Maia 400',
    subtitle: 'Club Novice',
    family: 'Maia Human Bot',
    elo: 400,
    tagline: 'Direct queen sorties, fast captures, and fearless club intuition.',
    chat: Object.freeze({
      opening: [
        'I like getting my pieces out fast—let us see what happens.',
        'That opening looks familiar. I am going straight for the center.',
        'No long theory here, just active pieces right away.'
      ],
      capture: [
        'That piece looked undefended, so I went for it.',
        'When I see a trade on the board, I usually take.',
        'Clearing a piece off the board makes things simpler for me.'
      ],
      check: [
        'Check! Let us see where your king goes.',
        'Always check, it might be mate—or at least messy.'
      ],
      castle: [
        'Tucking my king away before anything wild starts.',
        'King is safe now. Time to push forward.'
      ],
      promotion: [
        'A fresh queen on the board—let us finish this!'
      ],
      quiet: [
        'I have a sneaky idea here. Let us see if it works.',
        'Pushing forward and keeping the board lively.',
        'My coach says to stop moving my queen early, so I am trying to behave.',
        'Let us see how you answer that.'
      ],
      tilt: [
        'Okay, that turned tricky fast—still hanging in there.',
        'I am definitely not tilted. Just thinking harder.',
        'Alright, time to complicate the board and fight back.'
      ],
      botMate: 'Checkmate! I actually spotted that one.',
      playerMate: 'That is checkmate—well played. Ready for a rematch?',
      draw: 'A draw! Hard-fought game.',
      resigned: 'Good game! Want to run it back right away?'
    })
  }),
  Object.freeze({
    id: 'looter',
    name: 'Maia 1100',
    subtitle: 'Material Hunter',
    family: 'Maia Human Bot',
    elo: 1100,
    tagline: 'Maia 1100 human instincts—snatches loose pawns and punishes slips.',
    chat: Object.freeze({
      opening: [
        'Solid setup so far. I am watching every loose pawn.',
        'Standard club opening—let us see who blinks first.',
        'Developing naturally and keeping an eye on your pieces.'
      ],
      capture: [
        'Material is material—happy to take that.',
        'That piece looked lonely, so I picked it up.',
        'I will gladly simplify when it helps my count.'
      ],
      check: [
        'Check—forcing your king to make a decision.',
        'Keeping the initiative with a check.'
      ],
      castle: [
        'King tucked safely away and rook ready to join.',
        'Castled up. Now I can hunt for targets.'
      ],
      promotion: [
        'Pawn promoted—material advantage secured.'
      ],
      quiet: [
        'Building pressure and waiting for a loose square.',
        'Practical move. Let us see how you defend this.',
        'Keeping everything guarded before I strike.',
        'Your turn—watch the tactics.'
      ],
      tilt: [
        'That was not part of the plan. Time to win it back.',
        'Not looking at the clock now—staying focused.',
        'Sharp turn there. Let us keep fighting.'
      ],
      botMate: 'Checkmate—that attack broke right through.',
      playerMate: 'Checkmate. You outplayed me there—rematch?',
      draw: 'A draw. Neither of us gave an inch.',
      resigned: 'Resignation accepted—run the review to see where the tide turned.'
    })
  }),
  Object.freeze({
    id: 'fan',
    name: 'Maia 1500',
    subtitle: 'Theory Student',
    family: 'Maia Human Bot',
    elo: 1500,
    tagline: 'Maia 1500 club repertoire—natural development and sharp middlegame ideas.',
    chat: Object.freeze({
      opening: [
        'I have seen this structure in plenty of club games.',
        'Good opening flow—fighting for the central squares.',
        'Keeping piece harmony while we leave the opening.'
      ],
      capture: [
        'Changing the pawn structure right on cue.',
        'That exchange fits the plan for this position.',
        'Taking to open lines for my remaining pieces.'
      ],
      check: [
        'Check—testing your king coordination.',
        'A timely check to keep the tempo.'
      ],
      castle: [
        'King safe, rooks connected—textbook.',
        'Completing development and connecting the rooks.'
      ],
      promotion: [
        'Passed pawn converted right on schedule.'
      ],
      quiet: [
        'I like the look of this structure.',
        'Improving my worst-placed piece before committing.',
        'Controlling key squares and waiting for your break.',
        'Keeping the tension—your move.'
      ],
      tilt: [
        'One slip does not end the game. Staying composed.',
        'Tricky position—time to complicate the middlegame.',
        'I know this structure well enough to defend it.'
      ],
      botMate: 'Checkmate—the plan came together cleanly.',
      playerMate: 'Clean checkmate. Great game—want another?',
      draw: 'Drawn game. Very balanced play from both sides.',
      resigned: 'Good sparring game. Check the critical moments in Review when ready.'
    })
  }),
  Object.freeze({
    id: 'captain',
    name: 'Maia 1900',
    subtitle: 'Positional Tactician',
    family: 'Maia Human Bot',
    elo: 1900,
    tagline: 'Maia 1900 human strength—pressures open files and punishes passive play.',
    chat: Object.freeze({
      opening: [
        'Clean development—fighting for long-term space.',
        'Respecting the center while preparing a middlegame plan.',
        'Balanced opening; the real test starts soon.'
      ],
      capture: [
        'Transforming the structure while the timing is right.',
        'Removing an active defender before pushing on.',
        'Precision trade—keeping the better pieces on the board.'
      ],
      check: [
        'Check—disrupting your coordination.',
        'Tightening the net with tempo.'
      ],
      castle: [
        'King secured; now the rooks can contest the open files.',
        'Castled and ready to fight for the initiative.'
      ],
      promotion: [
        'That passed pawn could not be stopped.'
      ],
      quiet: [
        'Steadily increasing the pressure across the board.',
        'Prophylaxis first, then the tactical break.',
        'You left a key file unguarded—let us see if you can hold.',
        'Calm improvement. Over to you.'
      ],
      tilt: [
        'Sharp resource—I need to calculate one ply deeper.',
        'The initiative can still swing back.',
        'Tough fight from both sides. Staying sharp.'
      ],
      botMate: 'Checkmate—the pressure finally told.',
      playerMate: 'Well-calculated checkmate. I will want a rematch.',
      draw: 'A solid draw. Accurate defense.',
      resigned: 'Good fight. Review the turning point and come back for another round.'
    })
  }),
  Object.freeze({
    id: 'ghost',
    name: 'Maia 2200',
    subtitle: 'Master Human',
    family: 'Maia Human Bot',
    elo: 2200,
    tagline: 'Master-level human style—relentless quiet moves and crisp conversion.',
    chat: Object.freeze({
      opening: [
        'Measured opening play. Every tempo matters.',
        'Keeping full flexibility in the center.',
        'Calm setup—looking for subtle structural edges.'
      ],
      capture: [
        'Simplifying into a cleaner position.',
        'A calculated exchange to clarify the structure.',
        'Taking at the exact moment it favors my endgame.'
      ],
      check: [
        'A forcing check to restrict your options.',
        'Check—narrowing down your defensive resources.'
      ],
      castle: [
        'King safe; pieces coordinated for the long haul.',
        'Securing the king before opening the position.'
      ],
      promotion: [
        'Clean conversion to a new queen.'
      ],
      quiet: [
        'A quiet move can still carry a sharp threat.',
        'Tightening the position without rushing.',
        'Small improvements add up fast.',
        'Patience pays off in positions like this.'
      ],
      tilt: [
        'Interesting resource. Noted.',
        'This position is sharper than it looked—recalculating.',
        'You earned that counterplay. Let us play on.'
      ],
      botMate: 'Checkmate. A crisp finish.',
      playerMate: 'Impressive checkmate. Ready for another round?',
      draw: 'An accurate draw. Well played.',
      resigned: 'Well fought. Review the key phase and let us play again.'
    })
  })
]);

export const ALL_BOT_PERSONAS = Object.freeze([...BOT_PERSONAS, ...ADAPTIVE_BOT_PERSONAS]);

function deterministicIndex(seedText, length) {
  if (!length || length <= 1) return 0;
  let hash = 2166136261;
  const text = String(seedText || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % length;
}

/**
 * Deterministically picks a persona-consistent chat line based solely on
 * the persona, board event, ply, tilt level, and optional adaptive gear.
 * Never leaks eval scores or raw move notation, and never uses Math.random().
 */
export function buildDeterministicBotChat({
  persona,
  move = null,
  ply = 0,
  tilt = 0,
  adaptiveGear = 'steady',
  gameOver = false,
  isCheckmate = false,
  isDraw = false,
  playerDeliveredMate = false,
  playerResigned = false
} = {}) {
  const active = ALL_BOT_PERSONAS.find((item) => item.id === persona?.id) || persona || BOT_PERSONAS[1];
  const bank = active.chat || BOT_PERSONAS[1].chat;

  if (playerResigned) {
    return {
      text: bank.resigned || 'Good game—ready for a rematch whenever you are.',
      tilted: false,
      category: 'resigned'
    };
  }

  if (gameOver || isCheckmate || isDraw) {
    if (isCheckmate) {
      return {
        text: playerDeliveredMate ? bank.playerMate : bank.botMate,
        tilted: Boolean(playerDeliveredMate && tilt > 0),
        category: 'checkmate'
      };
    }
    return {
      text: bank.draw,
      tilted: false,
      category: 'draw'
    };
  }

  const san = String(move?.san || '');
  const uci = String(move?.uci || `${move?.from || ''}${move?.to || ''}`);
  const isPromotion = Boolean(move?.promotion) || san.includes('=');
  const isCheck = san.includes('+') || san.includes('#');
  const isCastle = san === 'O-O' || san === 'O-O-O' || san.startsWith('O-O');
  const isCapture = Boolean(move?.captured) || san.includes('x');
  const isTilted = Number(tilt) > 0;
  const isOpening = Number(ply) <= 8;

  let category = 'quiet';
  if (isPromotion) category = 'promotion';
  else if (isCheck) category = 'check';
  else if (isCastle) category = 'castle';
  else if (isTilted && Number(ply) % 2 === 0) category = 'tilt';
  else if (isCapture) category = 'capture';
  else if (isOpening) category = 'opening';
  else if (adaptiveGear === 'up' && bank.adaptUp?.length) category = 'adaptUp';
  else if (adaptiveGear === 'down' && bank.adaptDown?.length) category = 'adaptDown';
  else if (isTilted) category = 'tilt';

  const pool = bank[category] && bank[category].length ? bank[category] : bank.quiet;
  const idx = deterministicIndex(`${active.id}|${category}|${ply}|${uci}|${tilt}|${adaptiveGear}`, pool.length);
  return {
    text: pool[idx],
    tilted: category === 'tilt',
    category
  };
}
