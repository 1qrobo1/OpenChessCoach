import { Chess } from 'chess.js';
import { PIECE_NAMES, sanForUci } from './chess.js';
import { LICHESS_TACTIC_THEMES, detectCapturingDefender, detectExtendedTactics } from './tactics.js';

export { LICHESS_TACTIC_THEMES };

const FILES = 'abcdefgh';
const PIECE_VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 });
const PIECE_LABELS = Object.freeze({
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king'
});

const KNIGHT_DELTAS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1]
];
const KING_DELTAS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1],
  [0, 1], [1, -1], [1, 0], [1, 1]
];
const BISHOP_RAYS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_RAYS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const QUEEN_RAYS = [...BISHOP_RAYS, ...ROOK_RAYS];
const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);
const EXTENDED_CENTER = new Set(['c4', 'd4', 'e4', 'f4', 'c5', 'd5', 'e5', 'f5']);
const ENDGAME_CENTER = new Set(['c3', 'd3', 'e3', 'f3', 'c4', 'd4', 'e4', 'f4', 'c5', 'd5', 'e5', 'f5', 'c6', 'd6', 'e6', 'f6']);

// Curated dataset of distinct conversational coach headlines and follow-up
// commentary keyed by concrete tactical motifs, fork subtypes, and multi-move
// sequence patterns. Deterministic hashing picks varied phrasing so consecutive
// moves never feel copy-pasted.
export const COACH_FEEDBACK_DATASET = Object.freeze({
  checkmate: {
    headlines: [
      '{san} delivers checkmate — the king has nowhere left to hide.',
      'Game over! {san} seals checkmate on the spot.',
      '{san} lands the final blow and wraps up the king.',
      'Checkmate with {san}! That closes out the game cleanly.'
    ],
    followups: [
      'Every escape square is covered, ending the game immediately.',
      'Clean finish — you converted the attack without letting the king slip away.',
      'No defense left on the board — textbook way to bring the point home.'
    ]
  },
  backRankMate: {
    headlines: [
      'Back-rank checkmate! {san} punishes the boxed-in king on the {rank} rank.',
      '{san} slams the back door shut — the king is trapped behind its own pawns!',
      'Classic back-rank knockout: {san} ends the game right on the {rank} rank.'
    ],
    followups: [
      'Those pawns acted like prison bars instead of a shield — deadly finish.',
      'Always watch for back-rank weakness; here you spotted it and ended the game immediately.'
    ]
  },
  forcedMate: {
    headlines: [
      '{san} puts the opponent in a forced mate in {mate}.',
      '{san} locks the king into a mating net — mate in {mate} is unavoidable.',
      'Clinical strike: {san} sets up a forced checkmate in {mate}.'
    ],
    followups: [
      'Keep the checks coming — every quiet move now would let the king breathe.',
      'Calculate the forcing sequence to the end; there is no defense left.',
      'Stay concrete move by move — the mating net is completely airtight.'
    ]
  },
  missedMate: {
    headlines: [
      '{san} lets a forced checkmate slip through your fingers.',
      'You had a mating net here, but {san} lets the enemy king escape.',
      '{san} misses the knockout — {best} forced checkmate.'
    ],
    followups: [
      'When the king is boxed in, check every forcing move first — {best} ended the game on the spot.',
      '{best} kept the king in a vice and left zero defensive resources.'
    ]
  },
  allowsMate: {
    headlines: [
      '{san} walks straight into a forced mate in {mate}.',
      'Danger! {san} leaves the king exposed to mate in {mate}.',
      '{san} drops the guard on the king — {reply} starts a forced mating sequence.'
    ],
    followups: [
      'Before moving away from your king, scan opponent checks — {best} kept the back door shut.',
      '{best} held the king safe; after {san}, the mating net snaps closed.'
    ]
  },
  doubleCheck: {
    headlines: [
      'Double check! {san} hits the king from two directions at once.',
      'Lethal double check — {san} and the {slider} on {sliderSquare} both strike the king!',
      '{san} unleashes a devastating double check, forcing the king to run.'
    ],
    followups: [
      'Against a double check, blocking or capturing one attacker never works — the king is forced to move.',
      'Double checks are the sharpest weapon in chess: the king has to step aside while your attack pours in.'
    ]
  },
  familyFork: {
    headlines: [
      'Family fork! {san} hits the {targetA}, {targetB}, and {targetC} all at once!',
      'Triple threat — {san} lands on {to} and forks the {targetA}, {targetB}, and {targetC}!',
      'What a strike: {san} catches the {targetA}, {targetB}, and {targetC} in one net.'
    ],
    followups: [
      'Attacking three targets simultaneously is impossible to parry — scoop up the biggest prize next turn.',
      'That outpost on {to} just won the game on the spot; stay clean on the follow-up capture.'
    ]
  },
  royalFork: {
    headlines: [
      '{san} unleashes a royal fork, hitting the {targetA} and the {targetB} at once!',
      'Boom — {san} forks the {targetA} and the {targetB} with check!',
      '{san} lands a devastating double attack on the {targetA} and {targetB}.',
      'Textbook royal fork on {to}! The {targetA} and {targetB} are both in the crosshairs.'
    ],
    followups: [
      'Because the king must answer the check, the {targetB} is left helpless on the next move.',
      'There is no time to save both — once the king steps aside, you scoop up the {targetB}.',
      'A classic royal fork: the check buys the tempo needed to win the {targetB} cleanly.'
    ]
  },
  knightFork: {
    headlines: [
      'Sneaky knight fork! {san} leaps to {to}, hitting the {targetA} and the {targetB}.',
      '{san} plants the knight on {to} for a crisp fork on the {targetA} and {targetB}!',
      'Classic knight jump — {san} splits the {targetA} and the {targetB} in one bound.'
    ],
    followups: [
      'Knights thrive on dark-and-light jumping squares like {to} — your opponent can only rescue one piece.',
      'Once the higher-value piece retreats, cash in cleanly on the remaining target.',
      'That jumping outpost on {to} creates an unanswerable double attack.'
    ]
  },
  pawnFork: {
    headlines: [
      'Humble pawn, huge impact! {san} pushes forward to fork the {targetA} and {targetB}!',
      'Pawn fork on {to}! {san} attacks both the {targetA} and the {targetB} for the price of a pawn.',
      '{san} splits the {targetA} and the {targetB} with a ruthless little pawn push.'
    ],
    followups: [
      'Nothing hurts more than losing a piece to a pawn fork — whichever piece runs, the other drops.',
      'Even if your opponent counterattacks, you are guaranteed to emerge ahead in material.'
    ]
  },
  queenFork: {
    headlines: [
      '{san} swings the queen to {to}, double-attacking the {targetA} and the {targetB}!',
      'Queen fork! {san} threatens both the {targetA} and the {targetB} from {to}.',
      'Sharp queen geometry — {san} puts immediate simultaneous pressure on the {targetA} and {targetB}.'
    ],
    followups: [
      'Long-range queen forks catch loose pieces across the board — collect the undefended target next.',
      'Your opponent cannot cover both lines at once; keep your own queen safe after grabbing the material.'
    ]
  },
  fork: {
    headlines: [
      '{san} forks the {targetA} and the {targetB} in one stroke!',
      'Sharp tactic — {san} attacks both the {targetA} and the {targetB} simultaneously.',
      '{san} drops a nasty double attack on the {targetA} and the {targetB}.'
    ],
    followups: [
      'Your opponent can only rescue one piece, so you come out ahead in material next turn.',
      'Both targets are in the crosshairs — whichever one retreats, the other falls.',
      'That fork forces a concession right away; follow through cleanly on the undefended target.'
    ]
  },
  forkConversion: {
    headlines: [
      'Cash-in! {san} follows through on your {prev2San} fork and collects the {captured} on {to}.',
      'Just as planned — after the {prev2San} fork, {san} scoops up the {captured} cleanly!',
      '{san} completes the fork sequence from {prev2San}, banking the {captured} on {to}.'
    ],
    followups: [
      'Great tactical follow-through! Now that you have the extra material, keep pieces coordinated and trade down safely.',
      'You spotted the fork, forced the reply, and collected the prize — textbook two-move execution.'
    ]
  },
  forkSetup: {
    headlines: [
      'Clever setup: {san} eyes {forkSquare}, threatening a nasty fork on the next turn!',
      '{san} quietly loads the spring — if ignored, {threatMove} forks the {targetA} and {targetB}.',
      'Dangerous threat with {san}: you are setting up {threatMove} to split the {targetA} and {targetB}.'
    ],
    followups: [
      'Creating concrete fork threats like {threatMove} forces your opponent onto passive defense.',
      'Watch how {san} poses an immediate tactical question — if your opponent misses {threatMove}, material drops.'
    ]
  },
  missedFork: {
    headlines: [
      '{san} misses a crisp {forkKind} — {best} would have hit the {targetA} and {targetB} together.',
      'Tactic missed! Instead of {san}, {best} unleashed a {forkKind} on the {targetA} and {targetB}.',
      '{san} lets the opponent off the hook when {best} won material with a {forkKind}.'
    ],
    followups: [
      'Always scan jumping and checking squares for double attacks: {best} stretched the defense past its breaking point.',
      'After {best}, your opponent could not guard both the {targetA} and {targetB} at the same time.',
      'Retry this position and play {best} to see how cleanly the {forkKind} wins material.'
    ]
  },
  allowedFork: {
    headlines: [
      '{san} walks right into a {forkKind} — {reply} hits both your {targetA} and {targetB}!',
      'Careful: {san} allows {reply}, landing a {forkKind} on your {targetA} and {targetB}.',
      '{san} leaves a fork square wide open for {reply} to split your {targetA} and {targetB}.'
    ],
    followups: [
      'Check opponent forcing replies before committing — {best} kept both pieces out of fork range.',
      'Once {reply} lands, you can only save one piece; {best} sidestepped the tactic completely.'
    ]
  },
  brilliantSacrifice: {
    headlines: [
      'Brilliant! {san} sacrifices the {piece} on {to} to rip open the position.',
      'What a find — {san} boldly leaves the {piece} en prise for a crushing initiative.',
      'Pure flair: {san} offers up the {piece} and blows the defense wide open.'
    ],
    followups: [
      'Brilliant follow-up: accepting the {piece} runs straight into a decisive attack, while declining leaves you firmly in command.',
      'Brilliant follow-up: the sacrifice strips away key defenders — keep the forcing pressure going{pvNote}.',
      'Brilliant follow-up: material takes a back seat when the opponent\'s pieces cannot coordinate against the incoming threats{pvNote}.'
    ]
  },
  brilliantTactic: {
    headlines: [
      'Brilliant strike! {san} finds the hidden tactical resource that turns the game.',
      'Masterpiece move — {san} spots a deep tactic almost no one sees at the board.',
      '{san} is pure brilliance, seizing total control with a razor-sharp tactical blow.'
    ],
    followups: [
      'Brilliant follow-up: your opponent has no clean parry — every reply concedes material or king safety{pvNote}.',
      'Brilliant follow-up: stay concrete on the next few moves to cash in the full advantage{pvNote}.'
    ]
  },
  brilliantFollowUp: {
    headlines: [
      'Brilliant follow-up! {san} justifies your {prev2San} sacrifice and keeps the attack roaring.',
      'Ice-cold continuation: after {prev2San}, {san} maintains maximum pressure without giving a single tempo back.',
      '{san} is the exact follow-up your brilliant {prev2San} demanded.'
    ],
    followups: [
      'A sacrifice only works when the follow-up is just as sharp — {san} keeps the opponent completely tangled.',
      'You did not stop at the flashy move; backing up {prev2San} with {san} turns brilliance into real points.'
    ]
  },
  absolutePin: {
    headlines: [
      '{san} nails the {pinned} to the king with an absolute pin.',
      'Textbook pin: {san} freezes the {pinned} directly in front of the king.',
      '{san} locks down the {pinned} — it cannot legally move without exposing the king.'
    ],
    followups: [
      'Pile up pressure on the pinned {pinned}; an immobile defender is an easy target to win.',
      'Since the {pinned} is glued to the king, you can attack it again with a pawn or minor piece.'
    ]
  },
  relativePin: {
    headlines: [
      '{san} pins the {pinned} against the {shielded} behind it.',
      'Nice alignment — {san} puts the {pinned} in an awkward pin to the {shielded}.',
      '{san} ties down the {pinned} along the line to the {shielded}.'
    ],
    followups: [
      'Moving the {pinned} would drop the {shielded}, giving you lasting tactical leverage.',
      'Keep adding attackers to the pinned square — the {pinned} has very little freedom now.'
    ]
  },
  skewer: {
    headlines: [
      '{san} skewers the {front} straight through to the {behind}!',
      'X-ray vision! {san} drives the {front} aside to pick off the {behind} behind it.',
      '{san} lines up a clean skewer on the {front} and the {behind}.'
    ],
    followups: [
      'The {front} is forced to step out of the line of fire, leaving the {behind} stranded.',
      'Because the more valuable piece stands in front, it has to move and hand over the {behind}.'
    ]
  },
  discoveredCheck: {
    headlines: [
      '{san} unleashes a discovered check from the {slider} on {sliderSquare}!',
      'Sneaky tactic — moving the {piece} opens a discovered check from the {slider}.',
      '{san} clears the line for a lethal discovered check.'
    ],
    followups: [
      'While the king deals with the check from the {slider}, your {piece} gets a free tempo to wreak havoc.',
      'Discovered checks are pure tempo — the opponent cannot stop both the check and your follow-up threat.'
    ]
  },
  discoveredAttack: {
    headlines: [
      '{san} uncovers a discovered attack from the {slider} on the {target}.',
      'Clever move — {san} steps out of the way to aim the {slider} directly at the {target}.',
      '{san} springs a discovered attack, suddenly putting the {target} under fire.'
    ],
    followups: [
      'Two threats arrive on the same turn, making it tough for the opponent to defend everything.',
      'Watch how the {slider} comes alive the instant the lane opens up.'
    ]
  },
  backRankThreat: {
    headlines: [
      '{san} invades the back rank, putting the enemy king in immediate danger!',
      'Back-rank pressure! {san} targets the trapped king on the {rank} rank.',
      '{san} crashes onto the {rank} rank where the opponent has zero luft.'
    ],
    followups: [
      'Without an escape square for the king, every defender on the back rank is overloaded.',
      'Keep the files open — your opponent now has to spend precious time just preventing mate.'
    ]
  },
  punishedBlunder: {
    headlines: [
      'Clinical punishment! After {prevSan} slipped up, {san} immediately seizes control.',
      'Sharp eye — {prevSan} left a crack in the position and {san} jumped right through it.',
      'You did not let {prevSan} off the hook: {san} punishes the error on the spot.'
    ],
    followups: [
      'Punishing opponent slips right away is how winning games are built — keep the initiative rolling.',
      'Great alertness! When an opponent gives you an opening like {prevSan}, striking immediately pays off.'
    ]
  },
  missedPunishment: {
    headlines: [
      'Missed refutation! {prevSan} was a real slip, and {best} would have punished it cleanly.',
      '{san} lets {prevSan} off the hook — {best} seized the big chance instead.',
      'Right after {prevSan} blundered, {san} missed the knockout blow {best}.'
    ],
    followups: [
      'Whenever your opponent makes a suspicious move like {prevSan}, pause and scan forcing moves — {best} took over immediately.',
      'Hit "Retry this move" and look for {best} to practice punishing opponent mistakes cleanly.'
    ]
  },
  momentumTurnaround: {
    headlines: [
      'Huge turnaround! {san} flips a tough position right back into the fight.',
      'Never give up — {san} punishes the opening and swings momentum back your way!',
      'Clutch resource: {san} drags the game back from the brink after {prevSan}.'
    ],
    followups: [
      'Staying calm in worse positions creates comebacks like this — now play solidly to consolidate.',
      'That single move completely changed the story of the game; stay alert and keep building.'
    ]
  },
  consecutiveErrors: {
    headlines: [
      '{san} compounds the earlier slip — two rocky moves in a row hand over real initiative.',
      'Pause and reset: after {prev2San} went astray, {san} lets the position slide further.',
      '{san} follows up a tough prior turn with another slip where {best} steadied the ship.'
    ],
    followups: [
      'Back-to-back mistakes usually happen from rushing after a bad move — take a breath and check {best}.',
      'When a position gets messy, switch to safety-first thinking: {best} stopped the bleeding.'
    ]
  },
  queenTradeAhead: {
    headlines: [
      'Smart simplification: {san} trades queens while ahead to remove counterplay.',
      '{san} swaps the queens off — with the advantage on your side, the endgame gets much easier.',
      'Practical chess! {san} takes the queens off the board and steers toward a clean conversion.'
    ],
    followups: [
      'Trading queens when you are ahead is the cleanest way to deny tactical tricks and cruise home.',
      'With the most dangerous attacking pieces gone, your extra edge becomes straightforward to convert.'
    ]
  },
  queenTradeEven: {
    headlines: [
      '{san} exchanges queens, steering the game straight into a technical endgame.',
      'Queens come off with {san} — now piece activity and pawn structure take center stage.',
      '{san} completes the queen swap, cooling down the tactical fireworks.'
    ],
    followups: [
      'Without queens on the board, bring your king toward the center and fight for open files with your rooks.',
      'Endgame mode activated — every pawn push and active rook square matters twice as much now.'
    ]
  },
  recaptureSequence: {
    headlines: [
      '{san} recaptures cleanly on {to}, keeping your structure intact after {prevSan}.',
      'Straightforward recapture: {san} takes back on {to} without surrendering the initiative.',
      '{san} answers {prevSan} with the cleanest recapture on {to}.'
    ],
    followups: [
      'With the trade settled on {to}, look at which open file or diagonal just freed up for your pieces.',
      'Good discipline — recapture with the piece that keeps your coordination healthiest.'
    ]
  },
  doubledRooks: {
    headlines: [
      'Rook battery! {san} doubles your rooks on the {file}-file for serious pressure.',
      '{san} aligns both rooks down the {file}-file — heavy artillery ready to invade.',
      'Textbook rook play: {san} stacks the rooks on the {file}-file.'
    ],
    followups: [
      'Doubled rooks on an open file dominate the board — look to break into the 7th or 8th rank next.',
      'Heavy pieces work best in pairs; your opponent will struggle to contest the {file}-file now.'
    ]
  },
  oppositeSideCastling: {
    headlines: [
      '{san} castles to the opposite wing — get ready for a sharp attacking race!',
      'Opposite-side castling with {san}! Both kings are now targets for a pawn storm.',
      '{san} tucks the king away on the opposite flank, setting up a fierce tactical battle.'
    ],
    followups: [
      'In opposite-side castling, speed is everything — launch your wing pawns at the enemy king before theirs reach yours.',
      'Keep your own king shelter tight while opening lines toward the opponent\'s castled side.'
    ]
  },
  endgameKingActivity: {
    headlines: [
      'Active endgame king! {san} marches the king toward the center to join the fight.',
      '{san} activates the king on {to} — in the endgame, the king is a frontline piece.',
      'Strong endgame technique: {san} steps the king forward to control key squares.'
    ],
    followups: [
      'In low-material endgames, an active king is often worth an extra minor piece.',
      'Keep using your king to shoulder away the enemy king and escort your pawns up the board.'
    ]
  },
  openingFriedLiver: {
    headlines: [
      'Sharp knight raid! {san} launches the Two Knights / Fried Liver pressure straight at f7.',
      '{san} aims directly at the vulnerable f7 square — classic attacking opening play.'
    ],
    followups: [
      'Black has to answer carefully with d5; stay alert for tactical complications around f7 and c7.',
      'Keep your pieces aimed at the king before Black can finish development and castle.'
    ]
  },
  openingScholarsThreat: {
    headlines: [
      '{san} brings the queen out early to eye f7 and e5 — sharp, aggressive opening play.',
      'Early queen sortie with {san}, immediately testing whether your opponent knows the defense.'
    ],
    followups: [
      'Early queen attacks can score quick points, just be ready to retreat cleanly if the opponent develops with tempo against your queen.',
      'Watch out for developing moves that hit your queen — make sure you do not fall behind in piece development.'
    ]
  },
  openingEnglund: {
    headlines: [
      '{san} follows the tricky Englund Gambit lines — tactical fireworks right from move one.',
      'Classic Englund Gambit setup with {san}, trading a pawn for rapid activity and traps.'
    ],
    followups: [
      'In gambit openings, concrete calculation matters most — keep creating threats before White consolidates the extra pawn.',
      'Double-check every tactic around b2 and e5; small slips swing Englund positions fast.'
    ]
  },
  hungMovedPiece: {
    headlines: [
      '{san} drops the {piece} on {to} — it can simply be captured for free.',
      'Ouch! {san} puts the {piece} onto an attacked square with not enough protection.',
      '{san} hangs the {piece} on {to}, giving away material right away.'
    ],
    followups: [
      'Always do a quick blunder check on the destination square — {best} kept your {piece} safe.',
      'After {reply}, your {piece} vanishes without compensation; {best} avoided the loss.'
    ]
  },
  hungOtherPiece: {
    headlines: [
      '{san} leaves your {hungPiece} on {hungSquare} undefended and ripe for capture.',
      'Watch out — {san} forgets about the loose {hungPiece} on {hungSquare}.',
      '{san} lets your {hungPiece} on {hungSquare} hang while attending to another part of the board.'
    ],
    followups: [
      'Scan all attacked pieces before moving elsewhere — {best} protected or rescued your material.',
      'Loose pieces drop off! {best} kept everything defended and stayed solid.'
    ]
  },
  wonFreePiece: {
    headlines: [
      '{san} snaps up the undefended {captured} cleanly!',
      'Alert capture — {san} punishes the loose {captured} and pockets free material.',
      '{san} picks off the hanging {captured} without giving anything back.'
    ],
    followups: [
      'When you are up material, trade pieces smoothly and keep your king tucked away.',
      'Clean tactical awareness — now consolidate the extra material and deny counterplay.'
    ]
  },
  missedFreePiece: {
    headlines: [
      '{san} walks right past a free {captured} — {best} won it on the spot.',
      'You missed a hanging {captured}! {best} would have scooped it up cleanly.',
      '{san} spares the loose {captured} when {best} grabbed decisive material.'
    ],
    followups: [
      'Check every capture each turn: {best} took the undefended {captured} with zero strings attached.',
      'Spotting undefended pieces is the fastest way to climb — {best} immediately put you ahead.'
    ]
  },
  promotion: {
    headlines: [
      '{san} crowns a fresh {promoted} and transforms the endgame!',
      'Touchdown — {san} promotes to a {promoted} with overwhelming force.',
      '{san} marches all the way home to bring a new {promoted} onto the board.'
    ],
    followups: [
      'With a brand-new {promoted} in play, keep checks and mating threats front and center.',
      'Convert patiently — avoid stalemate traps and use your extra firepower cleanly.'
    ]
  },
  castling: {
    headlines: [
      '{san} tucks the king safely away and brings the rook into the fight.',
      'Smart development: {san} secures the king and connects the rooks.',
      '{san} prioritizes king safety while activating the rook toward the center.'
    ],
    followups: [
      'With the king sheltered, you are ready to contest the center and open files.',
      'Your rooks are linked now — look for an open or half-open file to claim next.'
    ]
  },
  rookSeventh: {
    headlines: [
      '{san} invades the 7th rank, putting immediate pressure on the opponent\'s pawns and king.',
      'Active rook play! {san} plants a rook deep in enemy territory on the 7th.',
      '{san} breaks onto the 7th rank where rooks do their biggest damage.'
    ],
    followups: [
      'A rook on the 7th ties down defenders and cuts off the enemy king — look to double up or harvest pawns.',
      'Keep that rook active; passive defense against a 7th-rank pig is miserable to play.'
    ]
  },
  passedPawn: {
    headlines: [
      '{san} pushes the passed pawn forward — every step makes it harder to stop.',
      'Passed pawns must be pushed! {san} advances a dangerous trump toward promotion.',
      '{san} marches the passer up the board, forcing the opponent\'s pieces onto defense.'
    ],
    followups: [
      'Support the pawn from behind with your rooks and pieces to tie down the enemy army.',
      'Even if it does not queen right away, this passer acts as a powerful decoy.'
    ]
  },
  book: {
    headlines: [
      '{san} follows main-line theory in {opening}.',
      'Right out of the book: {san} keeps you on well-charted ground in {opening}.',
      '{san} is classic {opening} theory, fighting naturally for space and development.'
    ],
    genericHeadlines: [
      '{san} is a solid book move, developing smoothly in the opening.',
      'Right on theory — {san} follows well-tested opening principles.',
      '{san} stays right inside standard opening theory.'
    ],
    followups: [
      'Keep developing your minor pieces and aim to castle before launching side attacks.',
      'Good opening discipline — finish development and connect your rooks.',
      'You are getting an easy, playable middlegame out of the opening.'
    ]
  },
  onlyMove: {
    headlines: [
      '{san} is the only move that keeps you alive here — sharp survival!',
      'Clutch find! {san} was the sole move holding the position together.',
      '{san} threads the needle — every alternative ran into trouble.'
    ],
    followups: [
      'Great composure under pressure; finding the one saving resource keeps the game in balance.',
      'You sidestepped every trap on the board — now look to stabilize and turn the tables.'
    ]
  },
  great: {
    headlines: [
      'Great find! {san} is the one standout move that seizes the initiative.',
      '{san} is a great move — you spotted the sharpest continuation in a critical spot.',
      'Strong calculation: {san} finds the key idea that sets real problems for your opponent.'
    ],
    followups: [
      'Moves like this swing games — keep following the forcing energy you just created.',
      'You found the exact resource the position demanded while other moves let the edge fade.'
    ]
  },
  best: {
    headlines: [
      '{san} is the engine\'s top choice, improving your position with precision.',
      'Spot on — {san} finds the strongest move on the board.',
      '{san} hits the mark, keeping maximum pressure and coordination.',
      'Accurate play: {san} is the best move available here.'
    ],
    captureHeadlines: [
      '{san} is the cleanest capture, keeping your pieces coordinated and active.',
      'Exact calculation — {san} wins the exchange of ideas on {to} at the right moment.'
    ],
    checkHeadlines: [
      '{san} throws in a crisp check, seizing the tempo as the best move.',
      'Strong forcing move — {san} checks the king and keeps the initiative in your hands.'
    ],
    developHeadlines: [
      '{san} brings the {piece} into the action on an ideal square — top engine choice.',
      'Harmonious development: {san} activates your {piece} right where it belongs.'
    ],
    centerHeadlines: [
      '{san} stakes a firm claim in the center — the exact move the engine likes best.',
      'Strong central control: {san} grabs key squares and opens lines for your pieces.'
    ],
    followups: [
      'Keep building on this harmony — your pieces are working well together.',
      'Accurate technique; you are not giving your opponent any easy targets.',
      'Clean positional instincts — every piece is pulling in the same direction.'
    ]
  },
  excellent: {
    headlines: [
      '{san} is an excellent move that keeps your position healthy and active.',
      'Very solid — {san} stays right near the top engine line.',
      '{san} is an excellent choice, maintaining control without unnecessary risk.',
      'Well played: {san} keeps the pressure on and improves your setup.'
    ],
    followups: [
      'Consistent, accurate moves like this wear opponents down over a full game.',
      'Almost indistinguishable from the engine\'s #1 pick ({best}) — very reliable play.',
      'Clean, practical chess — you keep all your trumps intact.'
    ]
  },
  good: {
    headlines: [
      '{san} is a playable move that keeps the game moving in a reasonable direction.',
      '{san} gets the job done, though {best} offered a touch more punch.',
      'Sensible choice — {san} stays solid even if {best} was slightly more ambitious.',
      'Practical move: {san} holds things together while {best} pushed slightly harder.'
    ],
    followups: [
      'No harm done here; if you want to squeeze more out of positions like this, compare {san} with {best}.',
      'Reasonable and steady — {best} just kept a bit more flexibility for the next few turns.',
      'Totally playable — look at {best} if you want to see a more active alternative.'
    ]
  },
  inaccuracy: {
    headlines: [
      '{san} is a slight slip — it lets some of your edge drift away.',
      '{san} is a little passive here; {best} kept much stronger pressure.',
      'Small inaccuracy: {san} gives the opponent breathing room that {best} denied.'
    ],
    followups: [
      'Not a disaster, just a missed chance to tighten the screws — {best} was more active.',
      'Look at how {best} kept your pieces aimed at the key squares instead.'
    ]
  },
  mistake: {
    headlines: [
      '{san} is a costly mistake that hands real counterplay to your opponent.',
      'Momentum shift — {san} drops control where {best} kept you comfortably on track.',
      '{san} runs into trouble; the position needed {best} to stay balanced.'
    ],
    followups: [
      'After {san}, the opponent can turn the tables{replyNote} — {best} held everything together.',
      'This is a great moment to retry: play {best} to see how much safer your position stays.'
    ]
  },
  miss: {
    headlines: [
      '{san} misses a golden opportunity — {best} would have put you firmly in the driver\'s seat.',
      'Big chance missed! {best} delivered a decisive blow that {san} passed up.',
      '{san} lets a winning shot go by when {best} cracked the position open.'
    ],
    followups: [
      'Pause whenever the opponent\'s pieces look loose — {best} cashed in immediately.',
      'Retry this position and try {best} to feel how quickly the attack takes over.'
    ]
  },
  blunder: {
    headlines: [
      '{san} is a serious blunder that turns the evaluation sharply against you.',
      'Tough break — {san} gives away a decisive advantage in one move.',
      '{san} collapses a playable position where {best} kept you right in the fight.'
    ],
    followups: [
      'Slow down on critical turns and run a quick check for threats{replyNote} — {best} saved the day.',
      'Hit "Retry this move" and look for {best} to build the habit of spotting the safer defense.'
    ]
  },
  smotheredMate: {
    headlines: [
      'Smothered checkmate! {san} traps the enemy king inside a cage of its own pieces.',
      'Picture-perfect smothered mate — {san} ends the game with the knight while the king is completely boxed in!',
      '{san} delivers a classic smothered mate on {kingSquare}!'
    ],
    followups: [
      'Few finishes in chess are sweeter than a smothered mate — the opponent\'s own defenders seal every escape square.',
      'Textbook knight geometry: when the king is surrounded by its own pieces, a single knight check ends the game.'
    ]
  },
  arabianMate: {
    headlines: [
      'Arabian checkmate! {san} teams up with the knight on {knightSquare} to mate the cornered king.',
      'Classic Arabian mate — {san} seals the corner while the knight on {knightSquare} guards the rook and escape square!'
    ],
    followups: [
      'Rook plus knight against a cornered king is one of the oldest mating patterns in chess — executed to perfection.',
      'Notice how the knight covers both the rook and the only diagonal flight square.'
    ]
  },
  hookMate: {
    headlines: [
      'Hook checkmate! {san} lands next to the king, backed up by the pawn-protected knight on {knightSquare}.',
      'Textbook hook mate — {san} completes the rook, knight, and pawn mating net!'
    ],
    followups: [
      'The rook, knight, and pawn lock together into an unbreakable chain around the king.',
      'Recognizing classic mating nets like the hook mate lets you spot forced finishes several moves early.'
    ]
  },
  queenSupportMate: {
    headlines: [
      'Checkmate! {san} delivers the kiss of death right beside the king, protected by your {supporter}.',
      'Clean mating finish — {san} steps right up to the king with full backup from your {supporter}.'
    ],
    followups: [
      'A protected queen right next to the enemy king takes away every flight square at once.',
      'Simple, clinical coordination — bringing one helper piece was all the queen needed to finish the game.'
    ]
  },
  capturingDefender: {
    headlines: [
      'Removing the defender! {san} eliminates the {removedDefender}, leaving the {exposedTarget} exposed.',
      'Sharp tactic — {san} chops down the {removedDefender} so the {exposedTarget} loses its protection!',
      '{san} undermines the defense by taking the {removedDefender} and hanging the {exposedTarget}.'
    ],
    followups: [
      'Whenever an enemy piece is guarded by just one defender, look to remove that defender first.',
      'Now that the {removedDefender} is gone, the {exposedTarget} is ripe for the taking.'
    ]
  },
  deflection: {
    headlines: [
      'Deflection! {san} drags the {defender} away from guarding the {guarded}.',
      'Clever deflection — {san} forces the {defender} to choose between its post and the {guarded}!',
      '{san} nudges the {defender} off duty, leaving the {guarded} vulnerable.'
    ],
    followups: [
      'A piece cannot stand on two squares at once — deflecting the {defender} cracks the whole defense open.',
      'Once the {defender} leaves its post, cash in cleanly on the {guarded}.'
    ]
  },
  attraction: {
    headlines: [
      'Decoy sacrifice! {san} lures the enemy {luredPiece} onto {lureSquare}.',
      'Attraction tactic — {san} offers the {sacrificed} to drag the {luredPiece} onto an exposed square!',
      'Bold decoy: {san} pulls the {luredPiece} straight onto {lureSquare} where your follow-up hits hard.'
    ],
    followups: [
      'Drawing a high-value piece like the {luredPiece} onto a vulnerable square sets up decisive forcing follow-ups.',
      'Accepting the {sacrificed} walks straight into your tactical web — keep the forcing moves coming.'
    ]
  },
  overloading: {
    headlines: [
      'Overloading! {san} asks the {defender} to guard both the {dutyA} and the {dutyB} at the same time.',
      'Too many jobs for one piece — {san} overloads the {defender} between the {dutyA} and {dutyB}!',
      'Crisp tactical squeeze: {san} stretches the {defender} past its breaking point.'
    ],
    followups: [
      'One defender cannot hold two attacked targets — whichever one it saves, the other collapses.',
      'Spotting overworked defenders is one of the highest-impact tactical habits in chess.'
    ]
  },
  interference: {
    headlines: [
      'Interference! {san} steps onto {square}, cutting off the {blockedSlider} from defending the {cutOffPiece}.',
      'Brilliant geometry — {san} blocks the {blockedSlider}\'s line and strands the {cutOffPiece}!',
      '{san} jams the defensive lane between the {blockedSlider} and the {cutOffPiece}.'
    ],
    followups: [
      'Interrupting a slider\'s line turns a protected piece into a loose target in a single move.',
      'With the {blockedSlider} shut out, your opponent cannot coordinate a clean defense.'
    ]
  },
  xrayAttack: {
    headlines: [
      'X-ray vision! {san} pressures the {target} right through the {through}.',
      'Subtle X-ray tactic — {san} lines up behind the {through} to control the {target}.',
      '{san} deploys an X-ray along the line through the {through} toward the {target}.'
    ],
    followups: [
      'Long-range pieces still exert real force through an intervening piece — any exchange opens the line immediately.',
      'Keep that X-ray alignment intact; it secretly decides every trade on that line.'
    ]
  },
  trappedPiece: {
    headlines: [
      'Trapped piece! {san} seals off every safe retreat for the {trapped}.',
      'Nowhere to run — {san} boxes in the {trapped} with zero safe escape squares!',
      'Clean squeeze: {san} springs the trap on the {trapped}.'
    ],
    followups: [
      'Before moving forward, your opponent\'s {trapped} ran out of breathing room — collect it cleanly on the next turn.',
      'Trapping an enemy piece without a wild sacrifice is one of the cleanest ways to win material.'
    ]
  },
  intermezzo: {
    headlines: [
      'Sharp intermezzo! Instead of blindly recapturing on {recaptureSquare}, {san} throws in a forcing in-between move.',
      'Zwischenzug! {san} slips in a crucial tempo before dealing with {recaptureSquare}.',
      'High-level instinct — {san} plays the in-between shot first instead of an automatic recapture.'
    ],
    followups: [
      'Always ask if you have a stronger check or threat before recapturing — an intermezzo often wins a clean tempo or piece.',
      'Breaking the habit of automatic recaptures unlocks tactics like {san}.'
    ]
  },
  desperado: {
    headlines: [
      'Smart desperado! Since your {piece} was already doomed, {san} grabs the {captured} on the way out.',
      'Making the best of a trap — {san} sells the attacked {piece} for the {captured} on {to}!'
    ],
    followups: [
      'When a piece cannot be saved, never give it up for free — grab as much material or damage as you can before it falls.',
      'Turning a lost piece into a desperado capture minimizes the damage and keeps you in the fight.'
    ]
  },
  clearance: {
    headlines: [
      'Clearance move! {san} vacates {vacatedSquare} so {incomingMove} can storm in next.',
      'Clever square clearance — {san} steps off {vacatedSquare} to open the runway for your attack.'
    ],
    followups: [
      'Sometimes the strongest move is simply getting out of your own pieces\' way so a heavier threat can land on {vacatedSquare}.',
      'Look how freeing {vacatedSquare} unlocks the exact follow-up your position needed.'
    ]
  },
  greekGift: {
    headlines: [
      'The Greek Gift sacrifice! {san} rips open the castled king on {square}!',
      'Classic Bxh7+/Bxh2+ storm — {san} tears away the king\'s pawn shelter for a raging attack!'
    ],
    followups: [
      'Follow through with knight checks and queen entry — the exposed king will struggle to find shelter.',
      'When the enemy king lacks an f6/f3 knight defender, the Greek Gift is one of chess\'s deadliest attacking weapons.'
    ]
  },
  exchangeSacrifice: {
    headlines: [
      'Positional exchange sacrifice! {san} gives up the rook for the {captured} on {square} for lasting domination.',
      'Bold exchange sac — {san} trades rook for {captured} to seize key squares and initiative.'
    ],
    followups: [
      'Material counts are not everything — here the dark/light squares and active pieces outweigh the extra exchange.',
      'Keep your minor pieces and pawns rolling forward so the opponent\'s rooks never find open files.'
    ]
  },
  underpromotion: {
    headlines: [
      'Stylish underpromotion! {san} promotes to a {promoted} instead of a queen for exact tactical reasons.',
      'Precision endgame craft — {san} chooses a {promoted} on {square}!'
    ],
    followups: [
      'Underpromoting avoids stalemate or lands an immediate check/fork that a queen could not deliver.',
      'Spotting when a {promoted} beats a queen is genuine chess mastery.'
    ]
  },
  enPassant: {
    headlines: [
      '{san} captures en passant, opening the file and catching the pawn in passing!',
      'Crisp en passant capture with {san}, reshaping the pawn structure right away.'
    ],
    followups: [
      'Remember en passant is only legal on the very next turn — good alertness using it here.',
      'Look at the newly opened file and diagonal left behind by {san}.'
    ]
  },
  missedSkewer: {
    headlines: [
      '{san} misses a clean skewer — {best} would have driven the {front} aside to win the {behind}.',
      'Skewer missed! {best} lined up the {front} and the {behind} on the same ray.'
    ],
    followups: [
      'Scan ranks, files, and diagonals for aligned high-value pieces — {best} won material immediately.',
      'Retry this position and try {best} to see how the skewer breaks through.'
    ]
  },
  missedPin: {
    headlines: [
      '{san} passes up a strong pin — {best} would have tied down the {pinned} to the {shielded}.',
      'Pin missed! {best} locked the {pinned} in front of the {shielded}.'
    ],
    followups: [
      'Pins freeze enemy defenders in place — {best} created immediate tactical pressure.',
      'Retry this position with {best} to feel how awkwardly tied up the {pinned} becomes.'
    ]
  },
  missedDiscovered: {
    headlines: [
      '{san} misses a sharp discovered attack — {best} opened the {slider} straight onto the {target}!',
      'Hidden tactic missed! {best} unleashed the {slider} on {sliderSquare} against the {target}.'
    ],
    followups: [
      'Always check what sits behind your moving piece — {best} revealed a devastating second threat.',
      'Play {best} on retry to see how the discovered line wins material or tempo.'
    ]
  },
  missedRemovingDefender: {
    headlines: [
      '{san} misses a removing-the-defender tactic — {best} eliminated the {removedDefender} and won the {exposedTarget}!',
      'Tactic missed! {best} chopped off the {removedDefender}, leaving the {exposedTarget} undefended.'
    ],
    followups: [
      'When an enemy piece looks defended, check whether you can capture its defender first — {best} did exactly that.',
      'Retry with {best} to practice undermining key defenders cleanly.'
    ]
  },
  missedBackRank: {
    headlines: [
      '{san} misses a crushing back-rank blow — {best} invaded the {rank} rank against the trapped king!',
      'Back-rank shot missed! {best} punished the boxed-in king on the {rank} rank.'
    ],
    followups: [
      'Whenever the enemy king has no escape square behind its pawns, check every back-rank invasion first.',
      'Try {best} on retry to see how immediately the back rank collapses.'
    ]
  },
  allowedSkewer: {
    headlines: [
      '{san} walks into a skewer — {reply} drives your {front} away and picks off the {behind}!',
      'Watch the alignment: {san} allows {reply} to skewer your {front} through to the {behind}.'
    ],
    followups: [
      'Avoid lining up your king, queen, and rooks on open ranks or diagonals — {best} kept them safe.',
      'After {reply}, the {front} must step aside and drop the {behind}; {best} avoided the skewer.'
    ]
  },
  allowedPin: {
    headlines: [
      '{san} steps into a nasty pin — {reply} freezes your {pinned} in front of your {shielded}!',
      'Careful: {san} lets {reply} pin your {pinned} to the {shielded}.'
    ],
    followups: [
      'Check open lines toward your king and queen before moving — {best} kept your pieces free.',
      'Once {reply} pins your {pinned}, defending becomes awkward; {best} sidestepped it cleanly.'
    ]
  },
  allowedDiscovered: {
    headlines: [
      '{san} allows a dangerous discovered attack — {reply} uncovers the {slider} on your {target}!',
      'Watch the X-ray line: {san} walks into {reply}, unleashing the {slider} against your {target}.'
    ],
    followups: [
      'Whenever an enemy slider lines up with your king or queen through another piece, stay alert — {best} broke the alignment.',
      '{best} stepped out of the discovered attack line before {reply} could strike.'
    ]
  },
  allowedBackRank: {
    headlines: [
      '{san} leaves your back rank wide open — {reply} invades the {rank} rank against your trapped king!',
      'Back-rank danger! {san} allows {reply} to crash onto the {rank} rank.'
    ],
    followups: [
      'Make luft or keep a heavy defender on the back rank — {best} kept your king safe.',
      'Check back-rank checks before leaving the {rank} rank unguarded; {best} prevented {reply}.'
    ]
  }
});

function hashSeed(input) {
  const str = String(input || '');
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pick(list, seed) {
  if (!Array.isArray(list) || !list.length) return '';
  return list[seed % list.length];
}

function fillTemplate(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) => (vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : ''));
}

function coordsOf(square) {
  if (!square || square.length !== 2) return null;
  const f = FILES.indexOf(square[0]);
  const r = Number(square[1]) - 1;
  if (f < 0 || r < 0 || r > 7) return null;
  return [f, r];
}

function squareAt(f, r) {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return `${FILES[f]}${r + 1}`;
}

function allSquares() {
  const out = [];
  for (let r = 0; r < 8; r += 1) {
    for (let f = 0; f < 8; f += 1) out.push(`${FILES[f]}${r + 1}`);
  }
  return out;
}

const ALL_SQUARES = allSquares();

// Exact board geometry attack map from a single square on `chess`.
function attackedSquaresFrom(chess, sq, piece) {
  const coords = coordsOf(sq);
  if (!coords || !piece) return [];
  const [f, r] = coords;
  const results = [];
  if (piece.type === 'p') {
    const dir = piece.color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      const target = squareAt(f + df, r + dir);
      if (target) results.push(target);
    }
    return results;
  }
  if (piece.type === 'n') {
    for (const [df, dr] of KNIGHT_DELTAS) {
      const target = squareAt(f + df, r + dr);
      if (target) results.push(target);
    }
    return results;
  }
  if (piece.type === 'k') {
    for (const [df, dr] of KING_DELTAS) {
      const target = squareAt(f + df, r + dr);
      if (target) results.push(target);
    }
    return results;
  }
  const rays = piece.type === 'b' ? BISHOP_RAYS : piece.type === 'r' ? ROOK_RAYS : QUEEN_RAYS;
  for (const [df, dr] of rays) {
    let nf = f + df;
    let nr = r + dr;
    while (nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
      const target = squareAt(nf, nr);
      results.push(target);
      if (chess.get(target)) break;
      nf += df;
      nr += dr;
    }
  }
  return results;
}

function getAttackers(chess, targetSq, byColor) {
  const attackers = [];
  for (const sq of ALL_SQUARES) {
    const piece = chess.get(sq);
    if (!piece || piece.color !== byColor) continue;
    const targets = attackedSquaresFrom(chess, sq, piece);
    if (targets.includes(targetSq)) {
      attackers.push({ square: sq, piece });
    }
  }
  return attackers;
}

function findKingSquare(chess, color) {
  for (const sq of ALL_SQUARES) {
    const p = chess.get(sq);
    if (p && p.color === color && p.type === 'k') return sq;
  }
  return null;
}

function nonPawnMaterialPoints(chess, color = null) {
  let total = 0;
  for (const sq of ALL_SQUARES) {
    const p = chess.get(sq);
    if (!p || p.type === 'k' || p.type === 'p') continue;
    if (color && p.color !== color) continue;
    total += PIECE_VALUES[p.type] || 0;
  }
  return total;
}

function forkKindLabel(fork) {
  if (!fork) return 'fork';
  if (fork.isFamily) return 'family fork';
  if (fork.isRoyal) return 'royal fork';
  if (fork.attackerType === 'n') return 'knight fork';
  if (fork.attackerType === 'p') return 'pawn fork';
  if (fork.attackerType === 'q') return 'queen fork';
  return 'fork';
}

function detectForkAtSquare(chess, sq, piece) {
  if (!chess || !sq || !piece) return null;
  const enemyColor = piece.color === 'w' ? 'b' : 'w';
  const attackerVal = PIECE_VALUES[piece.type] || 1;
  const attacked = attackedSquaresFrom(chess, sq, piece);
  const targets = [];

  for (const targetSq of attacked) {
    const target = chess.get(targetSq);
    if (!target || target.color !== enemyColor) continue;
    const targetVal = PIECE_VALUES[target.type] || 1;
    const defenders = getAttackers(chess, targetSq, enemyColor);
    const isUndefended = defenders.length === 0;
    const isHighValue = target.type === 'k' || targetVal > attackerVal || (targetVal >= 3 && isUndefended);
    if (isHighValue || (piece.type === 'p' && targetVal >= 3)) {
      targets.push({
        square: targetSq,
        type: target.type,
        label: `${PIECE_LABELS[target.type]} on ${targetSq}`,
        shortLabel: target.type === 'k' ? 'king' : `${PIECE_LABELS[target.type]} on ${targetSq}`,
        value: targetVal,
        undefended: isUndefended
      });
    }
  }

  if (targets.length < 2) return null;
  targets.sort((a, b) => b.value - a.value);
  const [first, second, third] = targets;
  if (first.type === 'p' && second.type === 'p') return null;

  const isRoyal = first.type === 'k';
  const isFamily = targets.length >= 3 && targets[2].value >= 3;
  const subtype = isFamily
    ? 'family-fork'
    : isRoyal
      ? 'royal-fork'
      : piece.type === 'n'
        ? 'knight-fork'
        : piece.type === 'p'
          ? 'pawn-fork'
          : piece.type === 'q'
            ? 'queen-fork'
            : 'fork';

  return {
    subtype,
    isRoyal,
    isFamily,
    attackerType: piece.type,
    attackerLabel: PIECE_LABELS[piece.type] || 'piece',
    square: sq,
    targetA: first,
    targetB: second,
    targetC: third || null,
    targets
  };
}

function detectForkOnMove(chessAfter, move) {
  if (!chessAfter || !move) return null;
  const movedPiece = chessAfter.get(move.to);
  if (!movedPiece) return null;
  return detectForkAtSquare(chessAfter, move.to, movedPiece);
}

// Detects when the moved piece now threatens a concrete fork on the player's
// next turn (e.g. Ng5 threatening Nxf7, or Nb5 threatening Nc7+).
function detectForkSetup(chessAfter, move) {
  if (!chessAfter || !move) return null;
  const movedPiece = chessAfter.get(move.to);
  if (!movedPiece || !['n', 'q', 'b', 'p'].includes(movedPiece.type)) return null;
  const moverColor = movedPiece.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';

  // Flip turn in FEN to probe mover's immediate follow-up threats from `move.to`.
  const parts = chessAfter.fen().split(' ');
  if (parts.length < 4) return null;
  parts[1] = moverColor;
  parts[3] = '-';
  let probe;
  try {
    probe = new Chess(parts.join(' '));
  } catch (_error) {
    return null;
  }

  let bestThreat = null;
  let candidateMoves = [];
  try {
    candidateMoves = probe.moves({ square: move.to, verbose: true });
  } catch (_error) {
    return null;
  }

  for (const cand of candidateMoves) {
    let sim;
    try {
      sim = new Chess(probe.fen());
      const played = sim.move({ from: cand.from, to: cand.to, promotion: cand.promotion || 'q' });
      if (!played) continue;
      const fork = detectForkOnMove(sim, played);
      if (!fork) continue;
      // Only flag genuinely dangerous fork setups (royal, family, or hitting Q/R).
      const valueSum = fork.targetA.value + fork.targetB.value;
      if (!fork.isRoyal && !fork.isFamily && valueSum < 10) continue;
      // Skip suiciding onto a square defended by a lesser piece unless supported or royal/family.
      const enemyDefenders = getAttackers(sim, cand.to, enemyColor);
      const mySupporters = getAttackers(sim, cand.to, moverColor);
      const minDef = enemyDefenders.length ? Math.min(...enemyDefenders.map((a) => PIECE_VALUES[a.piece.type])) : 99;
      const myVal = PIECE_VALUES[movedPiece.type] || 1;
      if (enemyDefenders.length > 0 && mySupporters.length === 0 && minDef <= myVal && !fork.isRoyal && !fork.isFamily) {
        continue;
      }
      const score = (fork.isFamily ? 200 : 0) + (fork.isRoyal ? 150 : 0) + valueSum + (mySupporters.length > 0 ? 15 : 0);
      if (!bestThreat || score > bestThreat.score) {
        bestThreat = {
          score,
          threatMove: played.san,
          forkSquare: cand.to,
          fork
        };
      }
    } catch (_error) {
      continue;
    }
  }
  return bestThreat;
}

function detectPinOrSkewerOnMove(chessAfter, move) {
  if (!chessAfter || !move) return null;
  const movedPiece = chessAfter.get(move.to);
  if (!movedPiece || !['b', 'r', 'q'].includes(movedPiece.type)) return null;
  const enemyColor = movedPiece.color === 'w' ? 'b' : 'w';
  const coords = coordsOf(move.to);
  if (!coords) return null;
  const [f, r] = coords;
  const rays = movedPiece.type === 'b' ? BISHOP_RAYS : movedPiece.type === 'r' ? ROOK_RAYS : QUEEN_RAYS;

  let bestPin = null;
  let bestSkewer = null;

  for (const [df, dr] of rays) {
    let nf = f + df;
    let nr = r + dr;
    let first = null;
    let second = null;
    while (nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
      const sq = squareAt(nf, nr);
      const occupant = chessAfter.get(sq);
      if (occupant) {
        if (!first) {
          if (occupant.color !== enemyColor) break;
          first = { square: sq, piece: occupant, value: PIECE_VALUES[occupant.type] };
        } else {
          if (occupant.color === enemyColor) {
            second = { square: sq, piece: occupant, value: PIECE_VALUES[occupant.type] };
          }
          break;
        }
      }
      nf += df;
      nr += dr;
    }
    if (!first || !second) continue;

    if (second.piece.type === 'k' && first.piece.type !== 'p') {
      const candidate = {
        kind: 'absolutePin',
        pinned: `${PIECE_LABELS[first.piece.type]} on ${first.square}`,
        shielded: 'king',
        score: 100 + first.value
      };
      if (!bestPin || candidate.score > bestPin.score) bestPin = candidate;
    } else if (second.piece.type === 'q' && first.value < second.value && first.piece.type !== 'p') {
      const candidate = {
        kind: 'relativePin',
        pinned: `${PIECE_LABELS[first.piece.type]} on ${first.square}`,
        shielded: `queen on ${second.square}`,
        score: 40 + first.value
      };
      if (!bestPin || candidate.score > bestPin.score) bestPin = candidate;
    }

    if (
      (first.piece.type === 'k' && second.value >= 3) ||
      (first.piece.type === 'q' && second.value >= 5) ||
      (first.piece.type === 'r' && second.value >= 3 && first.value > second.value)
    ) {
      const candidate = {
        kind: 'skewer',
        front: first.piece.type === 'k' ? 'king' : `${PIECE_LABELS[first.piece.type]} on ${first.square}`,
        behind: `${PIECE_LABELS[second.piece.type]} on ${second.square}`,
        score: first.value + second.value
      };
      if (!bestSkewer || candidate.score > bestSkewer.score) bestSkewer = candidate;
    }
  }

  return bestSkewer && bestSkewer.score >= 103 ? bestSkewer : (bestPin || bestSkewer);
}

function detectDiscoveredOnMove(chessBefore, chessAfter, move) {
  if (!chessBefore || !chessAfter || !move) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const movedPiece = chessAfter.get(move.to);
  const movedAttacks = movedPiece ? new Set(attackedSquaresFrom(chessAfter, move.to, movedPiece)) : new Set();
  const enemyKingSq = findKingSquare(chessAfter, enemyColor);
  const directCheck = Boolean(enemyKingSq && movedAttacks.has(enemyKingSq));

  for (const sq of ALL_SQUARES) {
    if (sq === move.to || sq === move.from) continue;
    const piece = chessAfter.get(sq);
    if (!piece || piece.color !== moverColor || !['b', 'r', 'q'].includes(piece.type)) continue;
    const beforePiece = chessBefore.get(sq);
    if (!beforePiece || beforePiece.type !== piece.type || beforePiece.color !== moverColor) continue;

    const beforeAttacks = new Set(attackedSquaresFrom(chessBefore, sq, beforePiece));
    const afterAttacks = attackedSquaresFrom(chessAfter, sq, piece);

    for (const targetSq of afterAttacks) {
      if (beforeAttacks.has(targetSq)) continue;
      const target = chessAfter.get(targetSq);
      if (!target || target.color !== enemyColor) continue;
      if (target.type === 'k') {
        return {
          kind: directCheck ? 'doubleCheck' : 'discoveredCheck',
          slider: PIECE_LABELS[piece.type],
          sliderSquare: sq,
          target: 'king'
        };
      }
      const targetVal = PIECE_VALUES[target.type];
      const defenders = getAttackers(chessAfter, targetSq, enemyColor);
      if (targetVal >= 5 || (targetVal >= 3 && defenders.length === 0)) {
        return {
          kind: 'discoveredAttack',
          slider: PIECE_LABELS[piece.type],
          sliderSquare: sq,
          target: `${PIECE_LABELS[target.type]} on ${targetSq}`
        };
      }
    }
  }
  return null;
}

function detectBackRankPattern(chessAfter, move, isCheckmate) {
  if (!chessAfter || !move || !['r', 'q'].includes(move.piece)) return null;
  const moverColor = move.color;
  const enemyColor = moverColor === 'w' ? 'b' : 'w';
  const backRank = moverColor === 'w' ? '8' : '1';
  const shieldRank = moverColor === 'w' ? '7' : '2';
  if (move.to[1] !== backRank) return null;
  const kingSq = findKingSquare(chessAfter, enemyColor);
  if (!kingSq || kingSq[1] !== backRank) return null;
  const kingCoords = coordsOf(kingSq);
  if (!kingCoords) return null;
  const [kf] = kingCoords;
  let trappedByPawns = 0;
  for (const df of [-1, 0, 1]) {
    const sq = squareAt(kf + df, Number(shieldRank) - 1);
    if (!sq) continue;
    const p = chessAfter.get(sq);
    if (p && p.color === enemyColor && p.type === 'p') trappedByPawns += 1;
  }
  if (trappedByPawns < 2) return null;
  const rankLabel = backRank === '8' ? '8th' : '1st';
  if (isCheckmate) return { kind: 'backRankMate', rank: rankLabel };
  if (chessAfter.isCheck()) return { kind: 'backRankThreat', rank: rankLabel };
  return null;
}

function detectDoubledRooks(chessAfter, move) {
  if (!chessAfter || !move || move.piece !== 'r') return null;
  const file = move.to[0];
  const moverColor = move.color;
  let otherRookRank = null;
  const myRank = Number(move.to[1]);
  for (let r = 1; r <= 8; r += 1) {
    if (r === myRank) continue;
    const p = chessAfter.get(`${file}${r}`);
    if (p && p.color === moverColor && p.type === 'r') {
      otherRookRank = r;
      break;
    }
  }
  if (!otherRookRank) return null;
  // Ensure no friendly pawns block the battery between the two rooks.
  const low = Math.min(myRank, otherRookRank);
  const high = Math.max(myRank, otherRookRank);
  for (let r = low + 1; r < high; r += 1) {
    const between = chessAfter.get(`${file}${r}`);
    if (between) return null;
  }
  return { file };
}

function detectOppositeSideCastling(chessAfter, move) {
  if (!chessAfter || !move) return false;
  const isKingSide = move.flags.includes('k');
  const isQueenSide = move.flags.includes('q');
  if (!isKingSide && !isQueenSide) return false;
  const enemyColor = move.color === 'w' ? 'b' : 'w';
  const enemyKingSq = findKingSquare(chessAfter, enemyColor);
  if (!enemyKingSq) return false;
  const enemyBackRank = enemyColor === 'w' ? '1' : '8';
  if (enemyKingSq[1] !== enemyBackRank) return false;
  if (isKingSide && ['a', 'b', 'c'].includes(enemyKingSq[0])) return true;
  if (isQueenSide && ['g', 'h'].includes(enemyKingSq[0])) return true;
  return false;
}

function detectHangingMovedPiece(chessAfter, move) {
  if (!chessAfter || !move) return false;
  const piece = chessAfter.get(move.to);
  if (!piece || piece.type === 'k') return false;
  const enemyColor = piece.color === 'w' ? 'b' : 'w';
  const attackers = getAttackers(chessAfter, move.to, enemyColor);
  if (!attackers.length) return false;
  const defenders = getAttackers(chessAfter, move.to, piece.color);
  const myVal = PIECE_VALUES[piece.type];
  const minAttackerVal = Math.min(...attackers.map((a) => PIECE_VALUES[a.piece.type]));
  if (defenders.length === 0 && myVal >= 3) return true;
  if (minAttackerVal < myVal && myVal >= 3) return true;
  if (attackers.length > defenders.length && myVal >= 3) return true;
  return false;
}

function detectHangingOtherPiece(chessAfter, move) {
  if (!chessAfter || !move) return null;
  const myColor = move.color;
  const enemyColor = myColor === 'w' ? 'b' : 'w';
  let worst = null;
  for (const sq of ALL_SQUARES) {
    if (sq === move.to) continue;
    const piece = chessAfter.get(sq);
    if (!piece || piece.color !== myColor || piece.type === 'k' || piece.type === 'p') continue;
    const attackers = getAttackers(chessAfter, sq, enemyColor);
    if (!attackers.length) continue;
    const defenders = getAttackers(chessAfter, sq, myColor);
    const val = PIECE_VALUES[piece.type];
    const minAttackerVal = Math.min(...attackers.map((a) => PIECE_VALUES[a.piece.type]));
    if (defenders.length === 0 || minAttackerVal < val) {
      if (!worst || val > worst.value) {
        worst = { piece: PIECE_LABELS[piece.type], square: sq, value: val };
      }
    }
  }
  return worst;
}

function isPassedPawnMove(chessAfter, move) {
  if (!chessAfter || !move || move.piece !== 'p') return false;
  const coords = coordsOf(move.to);
  if (!coords) return false;
  const [f, r] = coords;
  const enemyColor = move.color === 'w' ? 'b' : 'w';
  const dir = move.color === 'w' ? 1 : -1;
  if ((move.color === 'w' && r < 4) || (move.color === 'b' && r > 3)) return false;
  for (let nr = r + dir; nr >= 0 && nr <= 7; nr += dir) {
    for (const df of [-1, 0, 1]) {
      const sq = squareAt(f + df, nr);
      if (!sq) continue;
      const p = chessAfter.get(sq);
      if (p && p.color === enemyColor && p.type === 'p') return false;
    }
  }
  return true;
}

function tryPlayUci(fen, uci) {
  if (!fen || !uci || uci.length < 4) return null;
  try {
    const chess = new Chess(fen);
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
    if (!move) return null;
    return { chess, move };
  } catch (_error) {
    return null;
  }
}

function tryPlayRecord(record) {
  if (!record?.prevFen) return null;
  if (record.uci && record.uci.length >= 4) {
    const res = tryPlayUci(record.prevFen, record.uci);
    if (res) return res;
  }
  if (record.san) {
    try {
      const chess = new Chess(record.prevFen);
      const move = chess.move(record.san);
      if (move) return { chess, move };
    } catch (_error) {
      return null;
    }
  }
  return null;
}

function detectOpeningSequence(records, index, move) {
  if (!Array.isArray(records) || index < 2 || index > 11 || !move) return null;
  const sans = records.slice(0, index + 1).map((r) => String(r?.san || '').replace(/[+#?!]+$/g, ''));
  const line = sans.join(' ');
  if (/^e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5/.test(line) && (move.san === 'Ng5' || move.san === 'Nxf7')) {
    return 'openingFriedLiver';
  }
  if (/^e4 e5 (Qh5|Bc4 .* Qh5|Qf3)/.test(line) && move.piece === 'q' && ['h5', 'f3'].includes(move.to)) {
    return 'openingScholarsThreat';
  }
  if (/^d4 e5 dxe5 Nc6 Nf3 Qe7/.test(line) && index <= 6) {
    return 'openingEnglund';
  }
  return null;
}

function extractMateDistance(engine) {
  if (!engine) return null;
  if (engine.mate !== undefined && engine.mate !== null && Number.isFinite(Number(engine.mate))) {
    return Number(engine.mate);
  }
  const match = String(engine.score || '').match(/^#?(-?)M(-?\d+)/i);
  if (match) {
    const sign = match[1] === '-' ? -1 : 1;
    return sign * Math.abs(Number(match[2]));
  }
  return null;
}

function moverPerspectiveMate(mate, color) {
  if (mate === null || !Number.isFinite(mate) || mate === 0) return null;
  return color === 'b' ? -mate : mate;
}

function moverCp(engine, fallbackCp, color) {
  const raw = Number(engine?.rawCp ?? fallbackCp);
  if (!Number.isFinite(raw)) return null;
  return color === 'b' ? -raw : raw;
}

function formatPvHint(record, records, index) {
  const nextRec = Array.isArray(records) && Number.isInteger(index) ? records[index + 1] : null;
  const replyUci = record?.engineAfter?.bestMoveUci;
  const replySan = (replyUci && record?.fen ? sanForUci(record.fen, replyUci) : '') || record?.engineAfter?.bestMove || nextRec?.san || '';
  return replySan ? ` (watch out for ${replySan})` : '';
}

// Inspects the real chess position before and after `record` plus surrounding
// game-sequence history (`records[index - 2]`, `records[index - 1]`, `index + 1`)
// to detect concrete forks, fork setups/conversions, and multi-move patterns.
export function detectMoveMotifs(record, context = {}) {
  if (!record) return null;
  const color = record.color === 'b' ? 'b' : 'w';
  const type = record.classification?.type || '';
  const records = Array.isArray(context.records) ? context.records : [];
  const index = Number.isInteger(context.index) ? context.index : -1;
  const prevRec = index > 0 ? records[index - 1] : null;
  const prev2Rec = index > 1 ? records[index - 2] : null;

  const bestUci = record.classification?.bestMoveUci || record.engineBefore?.bestMoveUci || '';
  const bestSan = context.bestSan || (bestUci && record.prevFen ? sanForUci(record.prevFen, bestUci) : '') || record.classification?.bestMove || record.engineBefore?.bestMove || '';
  const replyUci = record.engineAfter?.bestMoveUci || records[index + 1]?.uci || '';
  const replySan = (replyUci && record.fen ? sanForUci(record.fen, replyUci) : '') || record.engineAfter?.bestMove || records[index + 1]?.san || '';

  let chessBefore = null;
  let played = null;
  try {
    if (record.prevFen) {
      chessBefore = new Chess(record.prevFen);
      played = tryPlayRecord(record);
    }
  } catch (_error) {
    played = null;
  }

  const move = played?.move || null;
  const chessAfter = played?.chess || null;
  const pieceLabel = move ? (PIECE_LABELS[move.piece] || PIECE_NAMES[move.piece] || 'piece') : 'piece';

  const isCheckmate = Boolean(chessAfter?.isCheckmate() || /#$/.test(String(record.san || '')));
  const mateBefore = moverPerspectiveMate(extractMateDistance(record.engineBefore), color);
  const mateAfter = moverPerspectiveMate(extractMateDistance(record.engineAfter), color);
  const beforeCp = moverCp(record.engineBefore, record.classification?.beforeCp, color);
  const afterCp = moverCp(record.engineAfter, record.classification?.afterCp, color);

  const fork = played ? detectForkOnMove(chessAfter, move) : null;
  const forkSetup = played && !fork ? detectForkSetup(chessAfter, move) : null;
  const pinOrSkewer = played ? detectPinOrSkewerOnMove(chessAfter, move) : null;
  const discovered = played && chessBefore ? detectDiscoveredOnMove(chessBefore, chessAfter, move) : null;
  const backRank = played ? detectBackRankPattern(chessAfter, move, isCheckmate) : null;
  const doubledRooks = played ? detectDoubledRooks(chessAfter, move) : null;
  const oppositeSideCastling = played ? detectOppositeSideCastling(chessAfter, move) : false;
  const openingPattern = detectOpeningSequence(records, index, move);

  // Pre-compute opponent's best reply once so both extended tactics (deflection,
  // attraction) and allowed-tactic checks share it without re-parsing.
  const replyPlay = replyUci && record.fen ? tryPlayUci(record.fen, replyUci) : null;
  const nextOwnRec = index >= 0 && index + 2 < records.length ? records[index + 2] : null;
  const extended = played
    ? detectExtendedTactics({
      chessBefore,
      chessAfter,
      move,
      isCheckmate,
      prevRec,
      nextOwnRec,
      replyPlay,
      afterCp
    })
    : detectExtendedTactics({});

  // Fork conversion sequence: mover's prior move (`prev2Rec`) landed a fork and
  // the current move captures one of those forked targets!
  let forkConversion = null;
  if (prev2Rec && prev2Rec.color === color && move?.captured) {
    const prev2Play = tryPlayRecord(prev2Rec);
    const prev2Fork = prev2Play ? detectForkOnMove(prev2Play.chess, prev2Play.move) : null;
    if (prev2Fork) {
      const hitTarget = prev2Fork.targets.find((t) => t.square === move.to || t.type === move.captured);
      if (hitTarget) {
        forkConversion = {
          prev2San: prev2Rec.san || '',
          captured: PIECE_LABELS[move.captured] || 'piece',
          to: move.to
        };
      }
    }
  }

  // Brilliant follow-up sequence: mover's previous turn was Brilliant and the
  // current move sustains the initiative cleanly.
  const brilliantFollowUp = Boolean(
    prev2Rec &&
    prev2Rec.color === color &&
    prev2Rec.classification?.type === 'brilliant' &&
    ['brilliant', 'great', 'only-move', 'best', 'excellent'].includes(type)
  );

  // Opponent blunder punishment vs missed punishment
  const prevOppType = prevRec && prevRec.color !== color ? (prevRec.classification?.type || '') : '';
  const oppSlipped = ['blunder', 'mistake', 'miss'].includes(prevOppType);
  const punishedBlunder = Boolean(
    oppSlipped &&
    ['brilliant', 'great', 'best'].includes(type) &&
    (prevOppType === 'blunder' || Boolean(move?.captured) || Boolean(chessAfter?.isCheck()) || (beforeCp !== null && beforeCp >= 120))
  );
  const missedPunishment = Boolean(
    ['blunder', 'mistake'].includes(prevOppType) &&
    ['miss', 'mistake', 'blunder'].includes(type) &&
    bestSan
  );
  const momentumTurnaround = Boolean(
    prevRec &&
    prevRec.color !== color &&
    prev2Rec &&
    prev2Rec.color === color &&
    moverCp(prev2Rec.engineAfter, prev2Rec.classification?.afterCp, color) !== null &&
    moverCp(prev2Rec.engineAfter, prev2Rec.classification?.afterCp, color) <= -180 &&
    afterCp !== null &&
    afterCp >= -40 &&
    ['brilliant', 'great', 'best'].includes(type)
  );

  // Consecutive error streak on mover's last two turns
  const consecutiveErrors = Boolean(
    prev2Rec &&
    prev2Rec.color === color &&
    ['mistake', 'miss', 'blunder'].includes(prev2Rec.classification?.type || '') &&
    ['mistake', 'miss', 'blunder'].includes(type)
  );

  // Recapture & Queen-trade sequences
  const prevTo = prevRec?.uci ? prevRec.uci.slice(2, 4) : '';
  const isRecapture = Boolean(
    prevRec &&
    prevRec.color !== color &&
    move?.captured &&
    prevTo &&
    prevTo === move.to &&
    (prevRec.captured || /x/.test(String(prevRec.san || '')))
  );
  let queenTrade = null;
  if (move?.captured === 'q' && chessAfter) {
    const enemyColor = color === 'w' ? 'b' : 'w';
    const myMat = nonPawnMaterialPoints(chessAfter, color);
    const enemyMat = nonPawnMaterialPoints(chessAfter, enemyColor);
    const prevTookQueen = Boolean(prevRec && prevRec.color !== color && /x/.test(String(prevRec.san || '')) && prevTo === move.to);
    const myQueenGone = !ALL_SQUARES.some((sq) => {
      const p = chessAfter.get(sq);
      return p && p.color === color && p.type === 'q';
    });
    if (prevTookQueen || myQueenGone) {
      queenTrade = { ahead: myMat > enemyMat + 1 || (afterCp !== null && afterCp >= 180) };
    }
  }

  // Endgame king activation
  const totalNonPawnMat = chessAfter ? nonPawnMaterialPoints(chessAfter) : 99;
  const isEndgame = totalNonPawnMat <= 16;
  const endgameKingActivity = Boolean(
    isEndgame &&
    move &&
    move.piece === 'k' &&
    ENDGAME_CENTER.has(move.to)
  );

  // Check if captured piece was undefended before capture
  let wonFreePiece = null;
  if (move?.captured && chessBefore && !isRecapture) {
    const enemyColor = color === 'w' ? 'b' : 'w';
    const defendersBefore = getAttackers(chessBefore, move.to, enemyColor);
    const capVal = PIECE_VALUES[move.captured] || 1;
    if (defendersBefore.length === 0 && capVal >= 3) {
      wonFreePiece = PIECE_LABELS[move.captured];
    }
  }

  const hungMovedPiece = played ? detectHangingMovedPiece(chessAfter, move) : false;
  const hungOtherPiece = played ? detectHangingOtherPiece(chessAfter, move) : null;

  // Analyze missed best move when the player did not play it (covers full Lichess tactic taxonomy!)
  let missedFork = null;
  let missedPinOrSkewer = null;
  let missedDiscovered = null;
  let missedRemovingDefender = null;
  let missedBackRank = null;
  let missedFreePiece = null;
  const sameAsBest = Boolean(bestUci && record.uci && bestUci.slice(0, 4) === record.uci.slice(0, 4));
  if (!sameAsBest && bestUci && record.prevFen && chessBefore) {
    const bestPlay = tryPlayUci(record.prevFen, bestUci);
    if (bestPlay) {
      missedFork = detectForkOnMove(bestPlay.chess, bestPlay.move);
      missedPinOrSkewer = detectPinOrSkewerOnMove(bestPlay.chess, bestPlay.move);
      missedDiscovered = detectDiscoveredOnMove(chessBefore, bestPlay.chess, bestPlay.move);
      missedRemovingDefender = detectCapturingDefender(chessBefore, bestPlay.chess, bestPlay.move);
      missedBackRank = detectBackRankPattern(bestPlay.chess, bestPlay.move, bestPlay.chess.isCheckmate());
      if (bestPlay.move.captured) {
        const enemyColor = color === 'w' ? 'b' : 'w';
        const defenders = getAttackers(chessBefore, bestPlay.move.to, enemyColor);
        if (defenders.length === 0 && (PIECE_VALUES[bestPlay.move.captured] || 1) >= 3) {
          missedFreePiece = PIECE_LABELS[bestPlay.move.captured];
        }
      }
    }
  }

  // Analyze opponent's refutation move for allowed tactics (fork, skewer, pin, discovered, back-rank)
  let allowedFork = null;
  let allowedPinOrSkewer = null;
  let allowedDiscovered = null;
  let allowedBackRank = null;
  if (replyPlay && chessAfter) {
    allowedFork = detectForkOnMove(replyPlay.chess, replyPlay.move);
    allowedPinOrSkewer = detectPinOrSkewerOnMove(replyPlay.chess, replyPlay.move);
    allowedDiscovered = detectDiscoveredOnMove(chessAfter, replyPlay.chess, replyPlay.move);
    allowedBackRank = detectBackRankPattern(replyPlay.chess, replyPlay.move, replyPlay.chess.isCheckmate());
  }

  const isCastling = Boolean(move && (move.flags.includes('k') || move.flags.includes('q') || /^O-O/.test(String(record.san || ''))));
  const isPromotion = Boolean(move?.promotion);
  const isRookSeventh = Boolean(move && move.piece === 'r' && ((color === 'w' && move.to[1] === '7') || (color === 'b' && move.to[1] === '2')));
  const isPassedPawn = Boolean(played && isPassedPawnMove(chessAfter, move));
  const isCheck = Boolean(chessAfter?.isCheck() || /\+$/.test(String(record.san || '')));
  const isDeveloping = Boolean(
    move &&
    ['n', 'b'].includes(move.piece) &&
    ((color === 'w' && move.from[1] === '1' && move.to[1] !== '1') || (color === 'b' && move.from[1] === '8' && move.to[1] !== '8'))
  );
  const isCentralPush = Boolean(move && move.piece === 'p' && (CENTER_SQUARES.has(move.to) || EXTENDED_CENTER.has(move.to)));

  // Collect canonical Lichess-style tactical themes triggered on this move
  const themes = [];
  if (extended.smotheredMate) themes.push('smotheredMate');
  if (extended.arabianMate) themes.push('arabianMate');
  if (extended.hookMate) themes.push('hookMate');
  if (extended.queenSupportMate) themes.push('queenSupportMate');
  if (backRank?.kind === 'backRankMate' || backRank?.kind === 'backRankThreat') themes.push('backRankMate');
  if (discovered?.kind === 'doubleCheck') themes.push('doubleCheck');
  if (discovered && discovered.kind !== 'doubleCheck') themes.push('discoveredAttack');
  if (fork) themes.push('fork');
  if (pinOrSkewer?.kind === 'skewer') themes.push('skewer');
  if (pinOrSkewer && pinOrSkewer.kind !== 'skewer') themes.push('pin');
  if (extended.capturingDefender) themes.push('capturingDefender');
  if (extended.deflection) themes.push('deflection');
  if (extended.attraction) themes.push('attraction');
  if (extended.overloading) themes.push('overloading');
  if (extended.interference) themes.push('interference');
  if (extended.xrayAttack) themes.push('xrayAttack');
  if (extended.trappedPiece) themes.push('trappedPiece');
  if (extended.intermezzo) themes.push('intermezzo');
  if (extended.desperado) themes.push('desperado');
  if (extended.clearance) themes.push('clearance');
  if (extended.greekGift) themes.push('greekGift');
  if (extended.exchangeSacrifice) themes.push('exchangeSacrifice');
  if (extended.underpromotion) themes.push('underpromotion');
  if (extended.enPassant) themes.push('enPassant');
  if (isPromotion && !extended.underpromotion) themes.push('promotion');
  if (isPassedPawn) themes.push('advancedPawn');
  if (isRookSeventh) themes.push('rookSeventh');
  if (wonFreePiece || hungMovedPiece) themes.push('hangingPiece');

  return {
    type,
    color,
    san: record.san || '',
    prevSan: prevRec?.san || '',
    prev2San: prev2Rec?.san || '',
    bestSan: sameAsBest ? '' : bestSan,
    replySan,
    pieceLabel,
    to: move?.to || '',
    from: move?.from || '',
    captured: move?.captured ? PIECE_LABELS[move.captured] : '',
    promoted: move?.promotion ? PIECE_LABELS[move.promotion] : '',
    isCheckmate,
    mateBefore,
    mateAfter,
    fork,
    forkSetup,
    forkConversion,
    pinOrSkewer,
    discovered,
    backRank,
    doubledRooks,
    oppositeSideCastling,
    openingPattern,
    brilliantFollowUp,
    punishedBlunder,
    missedPunishment,
    momentumTurnaround,
    consecutiveErrors,
    queenTrade,
    isRecapture,
    endgameKingActivity,
    wonFreePiece,
    hungMovedPiece,
    hungOtherPiece,
    missedFork,
    missedPinOrSkewer,
    missedDiscovered,
    missedRemovingDefender,
    missedBackRank,
    missedFreePiece,
    allowedFork,
    allowedPinOrSkewer,
    allowedDiscovered,
    allowedBackRank,
    isCastling,
    isPromotion,
    isRookSeventh,
    isPassedPawn,
    isCheck,
    isDeveloping,
    isCentralPush,
    ...extended,
    themes
  };
}

function selectForkBucket(fork) {
  if (!fork) return { motif: 'fork', badge: 'Fork', dataset: COACH_FEEDBACK_DATASET.fork };
  if (fork.isFamily) return { motif: 'family-fork', badge: 'Family fork', dataset: COACH_FEEDBACK_DATASET.familyFork };
  if (fork.isRoyal) return { motif: 'royal-fork', badge: 'Royal fork', dataset: COACH_FEEDBACK_DATASET.royalFork };
  if (fork.attackerType === 'n') return { motif: 'knight-fork', badge: 'Knight fork', dataset: COACH_FEEDBACK_DATASET.knightFork };
  if (fork.attackerType === 'p') return { motif: 'pawn-fork', badge: 'Pawn fork', dataset: COACH_FEEDBACK_DATASET.pawnFork };
  if (fork.attackerType === 'q') return { motif: 'queen-fork', badge: 'Queen fork', dataset: COACH_FEEDBACK_DATASET.queenFork };
  return { motif: 'fork', badge: 'Fork', dataset: COACH_FEEDBACK_DATASET.fork };
}

// Builds unique, context-aware headline + follow-up commentary + optional motif
// badge for a reviewed move using both single-move tactics and multi-move
// sequence patterns.
export function generateCoachFeedback(record, context = {}) {
  if (!record) {
    return {
      headline: 'Choose a move to see the coach note.',
      followup: '',
      badge: '',
      motif: 'idle',
      summary: 'Choose a move to see the coach note.'
    };
  }

  const m = detectMoveMotifs(record, context);
  const seed = hashSeed(`${record.ply || 0}|${record.san || ''}|${m.type}|${m.prevSan}|${record.fen || ''}`);
  const seed2 = hashSeed(`followup|${record.ply || 0}|${record.san || ''}|${m.type}|${m.prev2San}`);
  const isError = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(m.type);
  const isPositive = ['brilliant', 'great', 'only-move', 'best', 'excellent', 'good'].includes(m.type);
  const openingName = context.openingName || '';

  const pvNote = formatPvHint(record, context.records, context.index);
  const replyNote = m.replySan ? ` with ${m.replySan}` : '';
  const vars = {
    san: m.san,
    prevSan: m.prevSan || 'the last move',
    prev2San: m.prev2San || 'your previous move',
    best: m.bestSan || 'the engine\'s top choice',
    reply: m.replySan || 'the opponent\'s reply',
    replyNote,
    pvNote,
    piece: m.pieceLabel,
    to: m.to,
    captured: m.captured || m.wonFreePiece || m.missedFreePiece || 'piece',
    promoted: m.promoted || 'queen',
    opening: openingName
  };

  const build = (motif, badge, headlineTpl, followupTpl, extraVars = {}) => {
    const merged = { ...vars, ...extraVars };
    const headline = fillTemplate(headlineTpl, merged);
    const followup = followupTpl ? fillTemplate(followupTpl, merged) : '';
    return {
      motif,
      badge,
      headline,
      followup,
      summary: followup ? `${headline} ${followup}` : headline,
      themes: m.themes || []
    };
  };

  // 1. Checkmate delivered (including Smothered, Arabian, Hook, Back-rank, and Queen-support mates)
  if (m.isCheckmate) {
    if (m.smotheredMate) {
      return build(
        'smothered-mate',
        'Smothered mate',
        pick(COACH_FEEDBACK_DATASET.smotheredMate.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.smotheredMate.followups, seed2),
        { kingSquare: m.smotheredMate.kingSquare }
      );
    }
    if (m.arabianMate) {
      return build(
        'arabian-mate',
        'Arabian mate',
        pick(COACH_FEEDBACK_DATASET.arabianMate.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.arabianMate.followups, seed2),
        { knightSquare: m.arabianMate.knightSquare }
      );
    }
    if (m.hookMate) {
      return build(
        'hook-mate',
        'Hook mate',
        pick(COACH_FEEDBACK_DATASET.hookMate.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.hookMate.followups, seed2),
        { knightSquare: m.hookMate.knightSquare }
      );
    }
    if (m.backRank?.kind === 'backRankMate') {
      return build(
        'back-rank-mate',
        'Back-rank mate',
        pick(COACH_FEEDBACK_DATASET.backRankMate.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.backRankMate.followups, seed2),
        { rank: m.backRank.rank }
      );
    }
    if (m.queenSupportMate) {
      return build(
        'queen-support-mate',
        'Queen mate',
        pick(COACH_FEEDBACK_DATASET.queenSupportMate.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.queenSupportMate.followups, seed2),
        { supporter: m.queenSupportMate.supporter }
      );
    }
    return build(
      'checkmate',
      'Checkmate',
      pick(COACH_FEEDBACK_DATASET.checkmate.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.checkmate.followups, seed2)
    );
  }

  // 2. Brilliant moves get bespoke brilliant headline + brilliant follow-up
  if (m.type === 'brilliant') {
    if (m.fork) {
      const bucket = selectForkBucket(m.fork);
      return build(
        bucket.motif,
        'Brilliant fork',
        pick(bucket.dataset.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.brilliantSacrifice.followups, seed2),
        {
          targetA: m.fork.targetA.shortLabel,
          targetB: m.fork.targetB.shortLabel,
          targetC: m.fork.targetC?.shortLabel || ''
        }
      );
    }
    const isSacrifice = m.hungMovedPiece || m.captured;
    const set = isSacrifice ? COACH_FEEDBACK_DATASET.brilliantSacrifice : COACH_FEEDBACK_DATASET.brilliantTactic;
    return build(
      isSacrifice ? 'brilliant-sacrifice' : 'brilliant-tactic',
      isSacrifice ? 'Sacrifice' : 'Brilliant tactic',
      pick(set.headlines, seed),
      pick(set.followups, seed2)
    );
  }

  // 3. Mating nets: allows mate, missed mate, or forced mate delivered
  if (isError && m.mateAfter !== null && m.mateAfter < 0 && (m.mateBefore === null || m.mateBefore >= 0)) {
    return build(
      'allows-mate',
      'Allows mate',
      pick(COACH_FEEDBACK_DATASET.allowsMate.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.allowsMate.followups, seed2),
      { mate: Math.abs(m.mateAfter) }
    );
  }
  if (isError && m.mateBefore !== null && m.mateBefore > 0 && (m.mateAfter === null || m.mateAfter <= 0)) {
    return build(
      'missed-mate',
      'Missed mate',
      pick(COACH_FEEDBACK_DATASET.missedMate.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedMate.followups, seed2)
    );
  }
  if (isPositive && m.mateAfter !== null && m.mateAfter > 0 && Math.abs(m.mateAfter) <= 8) {
    return build(
      'forced-mate',
      `Mate in ${Math.abs(m.mateAfter)}`,
      pick(COACH_FEEDBACK_DATASET.forcedMate.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.forcedMate.followups, seed2),
      { mate: Math.abs(m.mateAfter) }
    );
  }

  // 4. Positive tactical blows: Double check, Fork (family/royal/knight/pawn/queen), Discovered, Skewer, Pin, Back-rank
  if (isPositive && m.discovered?.kind === 'doubleCheck') {
    return build(
      'double-check',
      'Double check',
      pick(COACH_FEEDBACK_DATASET.doubleCheck.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.doubleCheck.followups, seed2),
      { slider: m.discovered.slider, sliderSquare: m.discovered.sliderSquare }
    );
  }
  if (isPositive && m.fork) {
    const bucket = selectForkBucket(m.fork);
    return build(
      bucket.motif,
      bucket.badge,
      pick(bucket.dataset.headlines, seed),
      pick(bucket.dataset.followups, seed2),
      {
        targetA: m.fork.targetA.shortLabel,
        targetB: m.fork.targetB.shortLabel,
        targetC: m.fork.targetC?.shortLabel || ''
      }
    );
  }
  if (isPositive && m.discovered) {
    const set = m.discovered.kind === 'discoveredCheck'
      ? COACH_FEEDBACK_DATASET.discoveredCheck
      : COACH_FEEDBACK_DATASET.discoveredAttack;
    return build(
      m.discovered.kind === 'discoveredCheck' ? 'discovered-check' : 'discovered-attack',
      m.discovered.kind === 'discoveredCheck' ? 'Discovered check' : 'Discovered attack',
      pick(set.headlines, seed),
      pick(set.followups, seed2),
      {
        slider: m.discovered.slider,
        sliderSquare: m.discovered.sliderSquare,
        target: m.discovered.target
      }
    );
  }
  if (m.brilliantFollowUp) {
    return build(
      'brilliant-followup',
      'Brilliant follow-up',
      pick(COACH_FEEDBACK_DATASET.brilliantFollowUp.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.brilliantFollowUp.followups, seed2)
    );
  }
  if (isPositive && m.pinOrSkewer) {
    if (m.pinOrSkewer.kind === 'skewer') {
      return build(
        'skewer',
        'Skewer',
        pick(COACH_FEEDBACK_DATASET.skewer.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.skewer.followups, seed2),
        { front: m.pinOrSkewer.front, behind: m.pinOrSkewer.behind }
      );
    }
    const isAbs = m.pinOrSkewer.kind === 'absolutePin';
    const set = isAbs ? COACH_FEEDBACK_DATASET.absolutePin : COACH_FEEDBACK_DATASET.relativePin;
    return build(
      isAbs ? 'absolute-pin' : 'pin',
      isAbs ? 'Absolute pin' : 'Pin',
      pick(set.headlines, seed),
      pick(set.followups, seed2),
      { pinned: m.pinOrSkewer.pinned, shielded: m.pinOrSkewer.shielded }
    );
  }
  if (isPositive && m.backRank?.kind === 'backRankThreat') {
    return build(
      'back-rank-threat',
      'Back-rank threat',
      pick(COACH_FEEDBACK_DATASET.backRankThreat.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.backRankThreat.followups, seed2),
      { rank: m.backRank.rank }
    );
  }
  if (isPositive && m.greekGift) {
    return build(
      'greek-gift',
      'Greek gift',
      pick(COACH_FEEDBACK_DATASET.greekGift.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.greekGift.followups, seed2),
      { square: m.greekGift.square }
    );
  }
  if (isPositive && m.intermezzo) {
    return build(
      'intermezzo',
      'Intermezzo',
      pick(COACH_FEEDBACK_DATASET.intermezzo.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.intermezzo.followups, seed2),
      { recaptureSquare: m.intermezzo.recaptureSquare }
    );
  }
  if (isPositive && m.capturingDefender) {
    return build(
      'capturing-defender',
      'Removing defender',
      pick(COACH_FEEDBACK_DATASET.capturingDefender.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.capturingDefender.followups, seed2),
      {
        removedDefender: m.capturingDefender.removedDefender,
        exposedTarget: m.capturingDefender.exposedTarget
      }
    );
  }
  if (isPositive && m.interference) {
    return build(
      'interference',
      'Interference',
      pick(COACH_FEEDBACK_DATASET.interference.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.interference.followups, seed2),
      {
        blockedSlider: m.interference.blockedSlider,
        cutOffPiece: m.interference.cutOffPiece,
        square: m.interference.square
      }
    );
  }
  if (isPositive && m.attraction) {
    return build(
      'attraction',
      'Attraction',
      pick(COACH_FEEDBACK_DATASET.attraction.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.attraction.followups, seed2),
      {
        luredPiece: m.attraction.luredPiece,
        lureSquare: m.attraction.lureSquare,
        sacrificed: m.attraction.sacrificed
      }
    );
  }
  if (isPositive && m.deflection) {
    return build(
      'deflection',
      'Deflection',
      pick(COACH_FEEDBACK_DATASET.deflection.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.deflection.followups, seed2),
      {
        defender: m.deflection.defender,
        guarded: m.deflection.guarded
      }
    );
  }
  if (isPositive && m.overloading) {
    return build(
      'overloading',
      'Overloading',
      pick(COACH_FEEDBACK_DATASET.overloading.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.overloading.followups, seed2),
      {
        defender: m.overloading.defender,
        dutyA: m.overloading.dutyA,
        dutyB: m.overloading.dutyB
      }
    );
  }
  if (isPositive && m.trappedPiece) {
    return build(
      'trapped-piece',
      'Trapped piece',
      pick(COACH_FEEDBACK_DATASET.trappedPiece.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.trappedPiece.followups, seed2),
      { trapped: m.trappedPiece.trapped }
    );
  }
  if (isPositive && m.desperado) {
    return build(
      'desperado',
      'Desperado',
      pick(COACH_FEEDBACK_DATASET.desperado.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.desperado.followups, seed2),
      { piece: m.desperado.piece, captured: m.desperado.captured, to: m.desperado.to }
    );
  }
  if (isPositive && m.exchangeSacrifice) {
    return build(
      'exchange-sacrifice',
      'Exchange sac',
      pick(COACH_FEEDBACK_DATASET.exchangeSacrifice.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.exchangeSacrifice.followups, seed2),
      { captured: m.exchangeSacrifice.captured, square: m.exchangeSacrifice.square }
    );
  }
  if (isPositive && m.xrayAttack) {
    return build(
      'xray-attack',
      'X-ray',
      pick(COACH_FEEDBACK_DATASET.xrayAttack.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.xrayAttack.followups, seed2),
      { through: m.xrayAttack.through, target: m.xrayAttack.target }
    );
  }
  if (isPositive && m.clearance) {
    return build(
      'clearance',
      'Clearance',
      pick(COACH_FEEDBACK_DATASET.clearance.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.clearance.followups, seed2),
      { vacatedSquare: m.clearance.vacatedSquare, incomingMove: m.clearance.incomingMove }
    );
  }
  if (isPositive && m.underpromotion) {
    return build(
      'underpromotion',
      'Underpromotion',
      pick(COACH_FEEDBACK_DATASET.underpromotion.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.underpromotion.followups, seed2),
      { promoted: m.underpromotion.promoted, square: m.underpromotion.square }
    );
  }
  if (isPositive && m.enPassant) {
    return build(
      'en-passant',
      'En passant',
      pick(COACH_FEEDBACK_DATASET.enPassant.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.enPassant.followups, seed2)
    );
  }

  // 5. Error-specific tactical & sequence explanations (full Lichess tactic taxonomy for allowed & missed tactics!)
  if (isError && m.allowedBackRank) {
    return build(
      'allowed-back-rank',
      'Back-rank danger',
      pick(COACH_FEEDBACK_DATASET.allowedBackRank.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.allowedBackRank.followups, seed2),
      { rank: m.allowedBackRank.rank }
    );
  }
  if (isError && m.allowedFork) {
    return build(
      'allowed-fork',
      'Walks into fork',
      pick(COACH_FEEDBACK_DATASET.allowedFork.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.allowedFork.followups, seed2),
      {
        forkKind: forkKindLabel(m.allowedFork),
        targetA: m.allowedFork.targetA.shortLabel,
        targetB: m.allowedFork.targetB.shortLabel
      }
    );
  }
  if (isError && m.allowedDiscovered) {
    return build(
      'allowed-discovered',
      'Allows discovered',
      pick(COACH_FEEDBACK_DATASET.allowedDiscovered.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.allowedDiscovered.followups, seed2),
      { slider: m.allowedDiscovered.slider, target: m.allowedDiscovered.target }
    );
  }
  if (isError && m.allowedPinOrSkewer) {
    if (m.allowedPinOrSkewer.kind === 'skewer') {
      return build(
        'allowed-skewer',
        'Allows skewer',
        pick(COACH_FEEDBACK_DATASET.allowedSkewer.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.allowedSkewer.followups, seed2),
        { front: m.allowedPinOrSkewer.front, behind: m.allowedPinOrSkewer.behind }
      );
    }
    return build(
      'allowed-pin',
      'Allows pin',
      pick(COACH_FEEDBACK_DATASET.allowedPin.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.allowedPin.followups, seed2),
      { pinned: m.allowedPinOrSkewer.pinned, shielded: m.allowedPinOrSkewer.shielded }
    );
  }
  if (isError && m.missedBackRank && m.bestSan) {
    return build(
      'missed-back-rank',
      'Missed back rank',
      pick(COACH_FEEDBACK_DATASET.missedBackRank.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedBackRank.followups, seed2),
      { rank: m.missedBackRank.rank }
    );
  }
  if (isError && m.missedFork && m.bestSan) {
    return build(
      'missed-fork',
      'Missed fork',
      pick(COACH_FEEDBACK_DATASET.missedFork.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedFork.followups, seed2),
      {
        forkKind: forkKindLabel(m.missedFork),
        targetA: m.missedFork.targetA.shortLabel,
        targetB: m.missedFork.targetB.shortLabel
      }
    );
  }
  if (isError && m.missedDiscovered && m.bestSan) {
    return build(
      'missed-discovered',
      'Missed discovered',
      pick(COACH_FEEDBACK_DATASET.missedDiscovered.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedDiscovered.followups, seed2),
      {
        slider: m.missedDiscovered.slider,
        sliderSquare: m.missedDiscovered.sliderSquare,
        target: m.missedDiscovered.target
      }
    );
  }
  if (isError && m.missedPinOrSkewer && m.bestSan) {
    if (m.missedPinOrSkewer.kind === 'skewer') {
      return build(
        'missed-skewer',
        'Missed skewer',
        pick(COACH_FEEDBACK_DATASET.missedSkewer.headlines, seed),
        pick(COACH_FEEDBACK_DATASET.missedSkewer.followups, seed2),
        { front: m.missedPinOrSkewer.front, behind: m.missedPinOrSkewer.behind }
      );
    }
    return build(
      'missed-pin',
      'Missed pin',
      pick(COACH_FEEDBACK_DATASET.missedPin.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedPin.followups, seed2),
      { pinned: m.missedPinOrSkewer.pinned, shielded: m.missedPinOrSkewer.shielded }
    );
  }
  if (isError && m.missedRemovingDefender && m.bestSan) {
    return build(
      'missed-removing-defender',
      'Missed tactic',
      pick(COACH_FEEDBACK_DATASET.missedRemovingDefender.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedRemovingDefender.followups, seed2),
      {
        removedDefender: m.missedRemovingDefender.removedDefender,
        exposedTarget: m.missedRemovingDefender.exposedTarget
      }
    );
  }
  if (['mistake', 'miss', 'blunder'].includes(m.type) && m.hungMovedPiece) {
    return build(
      'hanging-piece',
      'Hanging piece',
      pick(COACH_FEEDBACK_DATASET.hungMovedPiece.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.hungMovedPiece.followups, seed2)
    );
  }
  if (['mistake', 'miss', 'blunder'].includes(m.type) && m.missedFreePiece && m.bestSan) {
    return build(
      'missed-free-piece',
      'Missed capture',
      pick(COACH_FEEDBACK_DATASET.missedFreePiece.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedFreePiece.followups, seed2),
      { captured: m.missedFreePiece }
    );
  }
  if (['mistake', 'blunder'].includes(m.type) && m.hungOtherPiece) {
    return build(
      'hung-other-piece',
      'Undefended piece',
      pick(COACH_FEEDBACK_DATASET.hungOtherPiece.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.hungOtherPiece.followups, seed2),
      { hungPiece: m.hungOtherPiece.piece, hungSquare: m.hungOtherPiece.square }
    );
  }
  if (m.missedPunishment) {
    return build(
      'missed-punishment',
      'Missed refutation',
      pick(COACH_FEEDBACK_DATASET.missedPunishment.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.missedPunishment.followups, seed2)
    );
  }
  if (m.consecutiveErrors) {
    return build(
      'consecutive-errors',
      'Reset focus',
      pick(COACH_FEEDBACK_DATASET.consecutiveErrors.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.consecutiveErrors.followups, seed2)
    );
  }

  // 6. Multi-move positive sequence patterns: Fork conversion, Brilliant follow-up, Fork setup, Momentum turnaround, Blunder punishment
  if (isPositive && m.forkConversion) {
    return build(
      'fork-conversion',
      'Fork cashed in',
      pick(COACH_FEEDBACK_DATASET.forkConversion.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.forkConversion.followups, seed2),
      {
        prev2San: m.forkConversion.prev2San,
        captured: m.forkConversion.captured,
        to: m.forkConversion.to
      }
    );
  }
  if (isPositive && m.forkSetup) {
    return build(
      'fork-setup',
      'Fork threat',
      pick(COACH_FEEDBACK_DATASET.forkSetup.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.forkSetup.followups, seed2),
      {
        forkSquare: m.forkSetup.forkSquare,
        threatMove: m.forkSetup.threatMove,
        targetA: m.forkSetup.fork.targetA.shortLabel,
        targetB: m.forkSetup.fork.targetB.shortLabel
      }
    );
  }
  if (m.momentumTurnaround) {
    return build(
      'momentum-turnaround',
      'Turnaround',
      pick(COACH_FEEDBACK_DATASET.momentumTurnaround.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.momentumTurnaround.followups, seed2)
    );
  }
  if (m.punishedBlunder) {
    return build(
      'punished-blunder',
      'Punished slip',
      pick(COACH_FEEDBACK_DATASET.punishedBlunder.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.punishedBlunder.followups, seed2)
    );
  }

  // 7. Opening sequence patterns & Opening book moves
  if (isPositive && m.openingPattern && COACH_FEEDBACK_DATASET[m.openingPattern]) {
    const set = COACH_FEEDBACK_DATASET[m.openingPattern];
    const badge = m.openingPattern === 'openingFriedLiver'
      ? 'Fried Liver attack'
      : m.openingPattern === 'openingScholarsThreat'
        ? 'Early queen raid'
        : 'Englund Gambit';
    return build(m.openingPattern, badge, pick(set.headlines, seed), pick(set.followups, seed2));
  }
  if (m.type === 'book') {
    const headline = openingName
      ? pick(COACH_FEEDBACK_DATASET.book.headlines, seed)
      : pick(COACH_FEEDBACK_DATASET.book.genericHeadlines, seed);
    return build('book', 'Book theory', headline, pick(COACH_FEEDBACK_DATASET.book.followups, seed2));
  }

  // 8. Positive positional, structural & sequence highlights
  if (isPositive && m.isPromotion) {
    return build(
      'promotion',
      'Promotion',
      pick(COACH_FEEDBACK_DATASET.promotion.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.promotion.followups, seed2)
    );
  }
  if (isPositive && m.wonFreePiece) {
    return build(
      'won-free-piece',
      'Free piece',
      pick(COACH_FEEDBACK_DATASET.wonFreePiece.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.wonFreePiece.followups, seed2),
      { captured: m.wonFreePiece }
    );
  }
  if (isPositive && m.queenTrade) {
    const set = m.queenTrade.ahead ? COACH_FEEDBACK_DATASET.queenTradeAhead : COACH_FEEDBACK_DATASET.queenTradeEven;
    return build(
      'queen-trade',
      m.queenTrade.ahead ? 'Simplification' : 'Queen trade',
      pick(set.headlines, seed),
      pick(set.followups, seed2)
    );
  }
  if (isPositive && m.oppositeSideCastling) {
    return build(
      'opposite-castling',
      'Opposite castling',
      pick(COACH_FEEDBACK_DATASET.oppositeSideCastling.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.oppositeSideCastling.followups, seed2)
    );
  }
  if (isPositive && m.isCastling) {
    return build(
      'castling',
      'King safety',
      pick(COACH_FEEDBACK_DATASET.castling.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.castling.followups, seed2)
    );
  }
  if (isPositive && m.doubledRooks) {
    return build(
      'doubled-rooks',
      'Rook battery',
      pick(COACH_FEEDBACK_DATASET.doubledRooks.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.doubledRooks.followups, seed2),
      { file: m.doubledRooks.file }
    );
  }
  if (isPositive && m.isRookSeventh) {
    return build(
      'rook-seventh',
      '7th rank',
      pick(COACH_FEEDBACK_DATASET.rookSeventh.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.rookSeventh.followups, seed2)
    );
  }
  if (isPositive && m.isPassedPawn) {
    return build(
      'passed-pawn',
      'Passed pawn',
      pick(COACH_FEEDBACK_DATASET.passedPawn.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.passedPawn.followups, seed2)
    );
  }
  if (isPositive && m.endgameKingActivity) {
    return build(
      'endgame-king',
      'Active king',
      pick(COACH_FEEDBACK_DATASET.endgameKingActivity.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.endgameKingActivity.followups, seed2)
    );
  }
  if (isPositive && m.isRecapture) {
    return build(
      'recapture',
      'Recapture',
      pick(COACH_FEEDBACK_DATASET.recaptureSequence.headlines, seed),
      pick(COACH_FEEDBACK_DATASET.recaptureSequence.followups, seed2)
    );
  }

  // 9. Classification-specific varied feedback pools (with positional flavor for best moves)
  if (m.type === 'only-move') {
    return build('only-move', 'Only move', pick(COACH_FEEDBACK_DATASET.onlyMove.headlines, seed), pick(COACH_FEEDBACK_DATASET.onlyMove.followups, seed2));
  }
  if (m.type === 'great') {
    return build('great', 'Key move', pick(COACH_FEEDBACK_DATASET.great.headlines, seed), pick(COACH_FEEDBACK_DATASET.great.followups, seed2));
  }
  if (m.type === 'best') {
    let pool = COACH_FEEDBACK_DATASET.best.headlines;
    if (m.isCheck) pool = COACH_FEEDBACK_DATASET.best.checkHeadlines;
    else if (m.captured) pool = COACH_FEEDBACK_DATASET.best.captureHeadlines;
    else if (m.isDeveloping) pool = COACH_FEEDBACK_DATASET.best.developHeadlines;
    else if (m.isCentralPush) pool = COACH_FEEDBACK_DATASET.best.centerHeadlines;
    return build('best', '', pick(pool, seed), pick(COACH_FEEDBACK_DATASET.best.followups, seed2));
  }
  if (m.type === 'excellent') {
    const followup = m.bestSan
      ? COACH_FEEDBACK_DATASET.excellent.followups[1]
      : pick([COACH_FEEDBACK_DATASET.excellent.followups[0], COACH_FEEDBACK_DATASET.excellent.followups[2]], seed2);
    return build('excellent', '', pick(COACH_FEEDBACK_DATASET.excellent.headlines, seed), followup);
  }
  if (m.type === 'good') {
    const headline = m.bestSan
      ? pick(COACH_FEEDBACK_DATASET.good.headlines.slice(1), seed)
      : COACH_FEEDBACK_DATASET.good.headlines[0];
    const followup = m.bestSan ? pick(COACH_FEEDBACK_DATASET.good.followups, seed2) : '';
    return build('good', '', headline, followup);
  }
  if (m.type === 'inaccuracy') {
    return build('inaccuracy', '', pick(COACH_FEEDBACK_DATASET.inaccuracy.headlines, seed), pick(COACH_FEEDBACK_DATASET.inaccuracy.followups, seed2));
  }
  if (m.type === 'mistake') {
    return build('mistake', '', pick(COACH_FEEDBACK_DATASET.mistake.headlines, seed), pick(COACH_FEEDBACK_DATASET.mistake.followups, seed2));
  }
  if (m.type === 'miss') {
    return build('miss', '', pick(COACH_FEEDBACK_DATASET.miss.headlines, seed), pick(COACH_FEEDBACK_DATASET.miss.followups, seed2));
  }
  if (m.type === 'blunder') {
    return build('blunder', '', pick(COACH_FEEDBACK_DATASET.blunder.headlines, seed), pick(COACH_FEEDBACK_DATASET.blunder.followups, seed2));
  }

  return build('played', '', `${m.san} was played.`, m.bestSan ? `Compare this with ${m.bestSan}.` : '');
}
