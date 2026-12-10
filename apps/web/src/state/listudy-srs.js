// Listudy-inspired Spaced Repetition & Opening Study Engine.
// Inspired by the open-source Listudy chess repertoire trainer (github.com/ArneVogel/listudy):
// - Leitner Box + SM-2 ease-factor spaced-repetition scheduling per position/ply
// - Multi-chapter PGN study parsing into trainable line cards
// - Curated starter studies ready to drill offline with zero account setup

import { Chess } from 'chess.js';
import { START_FEN } from './library.js';

export const LISTUDY_STORAGE_KEY = 'openchesscoach.listudySrs.v1';
export const LISTUDY_DECKS_KEY = 'openchesscoach.listudyDecks.v1';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Leitner box base intervals (Box 1..5) matching classic Listudy progression
export const LEITNER_INTERVALS_MS = [
  10 * MINUTE,  // Box 0 (lapsed / retry soon)
  4 * HOUR,     // Box 1
  1 * DAY,      // Box 2
  3 * DAY,      // Box 3
  7 * DAY,      // Box 4
  21 * DAY      // Box 5 (mastered)
];

export const STARTER_LISTUDY_DECKS = Object.freeze([
  {
    id: 'listudy-italian-giuoco',
    title: 'Italian Game — Giuoco Piano & Evans Gambit',
    side: 'w',
    eco: 'C50',
    description: 'Active central control, quick castling, and sharp tactical setups against 3...Bc5 and 3...Nf6.',
    chapters: [
      {
        id: 'italian-main',
        name: 'Giuoco Pianissimo Core',
        pgn: '[Event "Italian: Giuoco Pianissimo"]\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 {Prepares d2-d4 to seize the center.} Nf6 5. d3 d6 6. O-O O-O 7. Re1 {Overprotects e4 and frees f1 for the queenside knight maneuver.} a6 8. Bb3'
      },
      {
        id: 'italian-evans',
        name: 'Evans Gambit Thrust',
        pgn: '[Event "Italian: Evans Gambit"]\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 {Sacrifices a wing pawn for rapid central occupation and tempo.} Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O'
      }
    ]
  },
  {
    id: 'listudy-ruy-lopez',
    title: 'Ruy Lopez — Morphy Defense & Berlin',
    side: 'w',
    eco: 'C65',
    description: 'Classical pressure on e5 with long-term central and kingside initiative.',
    chapters: [
      {
        id: 'ruy-morphy',
        name: 'Closed Morphy Setup',
        pgn: '[Event "Ruy Lopez: Morphy Defense"]\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 {Maintains tension along the a4-e8 diagonal.} Nf6 5. O-O Be7 6. Re1 {Defends e4 so Bxc6 and Nxe5 becomes a real threat.} b5 7. Bb3 d6 8. c3'
      },
      {
        id: 'ruy-berlin',
        name: 'Anti-Berlin 4.d3',
        pgn: '[Event "Ruy Lopez: Anti-Berlin"]\n1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. d3 {Avoids the Berlin endgame while keeping a solid middlegame.} Bc5 5. c3 O-O 6. O-O d6 7. Nbd2'
      }
    ]
  },
  {
    id: 'listudy-sicilian-alapin',
    title: 'Anti-Sicilian — Alapin 2.c3 Repertoire',
    side: 'w',
    eco: 'B22',
    description: 'Clean classical center with c3+d4 avoiding sprawling open Sicilian theory.',
    chapters: [
      {
        id: 'alapin-nf6',
        name: 'Against 2...Nf6',
        pgn: '[Event "Alapin vs 2...Nf6"]\n1. e4 c5 2. c3 Nf6 3. e5 {Gains space immediately and kicks the knight.} Nd5 4. d4 cxd4 5. Nf3 Nc6 6. cxd4 d6 7. Bc4'
      },
      {
        id: 'alapin-d5',
        name: 'Against 2...d5',
        pgn: '[Event "Alapin vs 2...d5"]\n1. e4 c5 2. c3 d5 3. exd5 Qxd5 4. d4 Nf6 5. Nf3 e6 6. Be2 {Calm development before challenging the queen.} Nc6 7. O-O'
      }
    ]
  },
  {
    id: 'listudy-london-system',
    title: 'London System — Complete White Setup',
    side: 'w',
    eco: 'D02',
    description: 'Repeatable dark-square pyramid with a direct kingside attack against ...d5 and ...Nf6.',
    chapters: [
      {
        id: 'london-d5',
        name: 'Classical vs 1...d5',
        pgn: '[Event "London vs d5"]\n1. d4 d5 2. Bf4 {Develops the bishop outside the pawn chain before e3.} Nf6 3. e3 e6 4. Nd2 c5 5. c3 Nc6 6. Ngf3 Bd6 7. Bg3'
      },
      {
        id: 'london-kid',
        name: 'Jobava / Barry vs ...g6',
        pgn: '[Event "London vs King Indian Setup"]\n1. d4 Nf6 2. Bf4 g6 3. Nc3 {Prepares e4 and Qd2 to trade off the fianchettoed bishop.} d5 4. e3 Bg7 5. h4 O-O 6. Nf3'
      }
    ]
  },
  {
    id: 'listudy-queens-gambit-white',
    title: 'Queen’s Gambit — Exchange & Catalan Lines',
    side: 'w',
    eco: 'D35',
    description: 'Fight for central dominance on d4 and c4 with minority attacks and long-diagonal pressure.',
    chapters: [
      {
        id: 'qg-exchange',
        name: 'QGD Exchange Carlsbad',
        pgn: '[Event "QGD Exchange"]\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. cxd5 {Clarifies the center to launch a queenside minority attack or central e4 break.} exd5 5. Bg5 Be7 6. e3 c6 7. Bd3'
      },
      {
        id: 'qg-catalan',
        name: 'Catalan Fianchetto Setup',
        pgn: '[Event "Catalan Opening"]\n1. d4 Nf6 2. c4 e6 3. g3 {Fianchettoes the light-squared bishop to pressure the entire h1-a8 diagonal.} d5 4. Bg2 Be7 5. Nf3 O-O 6. O-O'
      }
    ]
  },
  {
    id: 'listudy-vienna-gambit',
    title: 'Vienna Game & Gambit — Aggressive 1.e4',
    side: 'w',
    eco: 'C25',
    description: 'Fast development with Nc3 and a punchy f4 break against 1...e5.',
    chapters: [
      {
        id: 'vienna-gambit',
        name: 'Vienna Gambit vs 2...Nf6',
        pgn: '[Event "Vienna Gambit"]\n1. e4 e5 2. Nc3 Nf6 3. f4 {Challenges the center immediately while keeping the f-file ready.} d5 4. fxe5 Nxe4 5. Nf3 Be7 6. d4'
      },
      {
        id: 'vienna-copycat',
        name: 'Vienna vs 2...Nc6',
        pgn: '[Event "Vienna vs Nc6"]\n1. e4 e5 2. Nc3 Nc6 3. Bc4 Nf6 4. d3 {Solidly supports e4 before playing f4.} Bc5 5. f4 d6 6. Nf3'
      }
    ]
  },
  {
    id: 'listudy-scotch-game',
    title: 'Scotch Game — Open Center Initiative',
    side: 'w',
    eco: 'C45',
    description: 'Immediate central confrontation on move 3 leading to active piece play.',
    chapters: [
      {
        id: 'scotch-classical',
        name: 'Classical 4...Bc5',
        pgn: '[Event "Scotch Classical"]\n1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 {Defends the d4 knight while eyeing c5.} Qf6 6. c3 Nge7 7. Bc4'
      },
      {
        id: 'scotch-schmidt',
        name: 'Schmidt 4...Nf6',
        pgn: '[Event "Scotch vs Nf6"]\n1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Nf6 5. Nxc6 {Damages Black structure before pushing e5.} bxc6 6. e5 Qe7 7. Qe2'
      }
    ]
  },
  {
    id: 'listudy-english-opening',
    title: 'English Opening — Symmetrical & Reversed Sicilian',
    side: 'w',
    eco: 'A20',
    description: 'Flexible flank control over d5 with a powerful g2 bishop.',
    chapters: [
      {
        id: 'english-e5',
        name: 'Reversed Sicilian 1...e5',
        pgn: '[Event "English Reversed Sicilian"]\n1. c4 e5 2. Nc3 Nf6 3. g3 {Prepares Bg2 to dominate the d5 square.} d5 4. cxd5 Nxd5 5. Bg2 Nb6 6. Nf3 Nc6 7. O-O'
      },
      {
        id: 'english-sym',
        name: 'Symmetrical English',
        pgn: '[Event "English Symmetrical"]\n1. c4 c5 2. Nc3 Nc6 3. g3 g6 4. Bg2 Bg7 5. Nf3 Nf6 6. O-O O-O 7. d4'
      }
    ]
  },
  {
    id: 'listudy-caro-kann',
    title: 'Caro-Kann Defense — Classical & Advance',
    side: 'b',
    eco: 'B12',
    description: 'Rock-solid structure with active light-squared bishop development for Black.',
    chapters: [
      {
        id: 'caro-advance',
        name: 'Advance Variation 3.e5 Bf5',
        pgn: '[Event "Caro-Kann Advance"]\n1. e4 c6 2. d4 d5 3. e5 Bf5 {Develops the bishop outside the pawn chain before playing ...e6.} 4. Nf3 e6 5. Be2 c5 {Strikes at White’s central chain immediately.} 6. Be3 cxd4 7. Nxd4 Ne7'
      },
      {
        id: 'caro-classical',
        name: 'Classical Exchange 4...Bf5',
        pgn: '[Event "Caro-Kann Classical"]\n1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5 5. Ng3 Bg6 6. h4 h6 7. Nf3 Nd7 {Prevents Ne5 while preparing ...Ngf6 and ...e6.}'
      }
    ]
  },
  {
    id: 'listudy-sicilian-najdorf',
    title: 'Sicilian Defense — Najdorf & Dragon Counterplay',
    side: 'b',
    eco: 'B90',
    description: 'Asymmetrical fighting defense aiming for queenside counterplay and central breaks.',
    chapters: [
      {
        id: 'sicilian-najdorf-core',
        name: 'Najdorf 5...a6 Structure',
        pgn: '[Event "Sicilian Najdorf"]\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 {Prevents Bb5/Nb5 and prepares ...e5 or ...b5 expansion.} 6. Be3 e5 7. Nb3 Be6'
      },
      {
        id: 'sicilian-dragon-core',
        name: 'Accelerated Dragon Fianchetto',
        pgn: '[Event "Accelerated Dragon"]\n1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 g6 {Unleashes the dark-squared bishop along the a1-h8 diagonal.} 5. Nc3 Bg7 6. Be3 Nf6 7. Bc4 O-O'
      }
    ]
  },
  {
    id: 'listudy-french-defense',
    title: 'French Defense — Advance & Classical Counterattack',
    side: 'b',
    eco: 'C02',
    description: 'Attack White’s d4 pawn chain directly with ...c5, ...Nc6, and ...Qb6.',
    chapters: [
      {
        id: 'french-advance',
        name: 'Advance Variation ...c5 Break',
        pgn: '[Event "French Advance"]\n1. e4 e6 2. d4 d5 3. e5 c5 {Undermines the base of White’s pawn chain on d4.} 4. c3 Nc6 5. Nf3 Qb6 6. a3 c4'
      },
      {
        id: 'french-classical',
        name: 'Classical 3.Nc3 Nf6',
        pgn: '[Event "French Classical"]\n1. e4 e6 2. d4 d5 3. Nc3 Nf6 4. e5 Nfd7 {Prepares ...c5 and ...f6 to break up White’s center.} 5. f4 c5 6. Nf3 Nc6 7. Be3'
      }
    ]
  },
  {
    id: 'listudy-queens-gambit',
    title: 'Queen’s Gambit Declined — Solid Black Defense',
    side: 'b',
    eco: 'D37',
    description: 'Classical d5 foothold with harmonious minor piece development and timely ...c5 break.',
    chapters: [
      {
        id: 'qgd-main',
        name: 'Orthodox Setup',
        pgn: '[Event "QGD Orthodox"]\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Nf3 Be7 5. Bf4 O-O 6. e3 c5 {Challenges White’s center once the king is tucked away.} 7. dxc5 Bxc5'
      },
      {
        id: 'qgd-slav',
        name: 'Slav Defense 2...c6',
        pgn: '[Event "Slav Defense"]\n1. d4 d5 2. c4 c6 {Supports d5 without blocking the c8 bishop.} 3. Nf3 Nf6 4. Nc3 dxc4 5. a4 Bf5 6. e3 e6'
      }
    ]
  },
  {
    id: 'listudy-kings-indian',
    title: 'King’s Indian Defense — Dynamic Kingside Storm',
    side: 'b',
    eco: 'E90',
    description: 'Hypermodern counterattack with ...Bg7, ...O-O, and an explosive ...e5 and ...f5 break.',
    chapters: [
      {
        id: 'kid-classical',
        name: 'Classical Mar del Plata Setup',
        pgn: '[Event "KID Classical"]\n1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O 6. Be2 e5 {Strikes back in the center right after castling.} 7. O-O Nc6 8. d5 Ne7'
      },
      {
        id: 'kid-c5',
        name: 'Countering with ...c5',
        pgn: '[Event "KID vs Four Pawns"]\n1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. f4 O-O 6. Nf3 c5 {Attacks White’s overextended center immediately.} 7. d5 e6'
      }
    ]
  },
  {
    id: 'listudy-nimzo-indian',
    title: 'Nimzo-Indian Defense — Control Over e4',
    side: 'b',
    eco: 'E20',
    description: 'Flexible piece control over e4 with rapid castling and structural pressure against doubled c-pawns.',
    chapters: [
      {
        id: 'nimzo-rubinstein',
        name: 'Rubinstein 4.e3 Setup',
        pgn: '[Event "Nimzo-Indian Rubinstein"]\n1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 {Pins the knight to contest e4 immediately.} 4. e3 O-O 5. Bd3 d5 6. Nf3 c5 7. O-O Nc6'
      },
      {
        id: 'nimzo-classical',
        name: 'Classical 4.Qc2 Setup',
        pgn: '[Event "Nimzo-Indian Classical"]\n1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. Qc2 O-O 5. a3 Bxc3+ 6. Qxc3 b6 {Develops the light-squared bishop onto the long diagonal.} 7. Bg5 Bb7'
      }
    ]
  }
]);

export function parseStudyChapterPgn(pgn, fallbackName = 'Study Line') {
  const raw = String(pgn || '').trim();
  if (!raw) return null;
  try {
    const chess = new Chess();
    chess.loadPgn(raw);
    const headers = chess.getHeaders();
    const history = chess.history({ verbose: true });
    if (!history.length) return null;
    const startFen = headers.FEN || START_FEN;
    const comments = new Map(chess.getComments().map(({ fen, comment }) => [fen, comment]));
    const replay = new Chess(startFen);
    const moves = history.map((move, index) => {
      const fenBefore = replay.fen();
      const played = replay.move({
        from: move.from,
        to: move.to,
        ...(move.promotion ? { promotion: move.promotion } : {})
      });
      const fenAfter = replay.fen();
      return {
        ply: index,
        san: played.san,
        uci: `${played.from}${played.to}${played.promotion || ''}`,
        from: played.from,
        to: played.to,
        color: played.color,
        fenBefore,
        fenAfter,
        comment: String(comments.get(fenAfter) || comments.get(fenBefore) || '').trim()
      };
    });
    return {
      name: headers.ChapterName || headers.Event || fallbackName,
      startFen,
      moves
    };
  } catch (_error) {
    return null;
  }
}

export function parseMultiChapterStudyPgn(pgnText, { title = 'Imported PGN Study', side = 'w' } = {}) {
  const text = String(pgnText || '').trim();
  if (!text) return null;
  const blocks = /\[Event\s/m.test(text)
    ? text.split(/(?=^\[Event\s)/m).map((b) => b.trim()).filter(Boolean)
    : [text];
  const chapters = [];
  blocks.forEach((block, idx) => {
    const parsed = parseStudyChapterPgn(block, `Chapter ${idx + 1}`);
    if (parsed) {
      chapters.push({
        id: `ch-${idx + 1}`,
        name: parsed.name,
        pgn: block,
        startFen: parsed.startFen,
        moves: parsed.moves
      });
    }
  });
  if (!chapters.length) return null;
  return {
    id: `custom-${Date.now().toString(36)}`,
    title: String(title || 'Imported PGN Study').trim().slice(0, 80),
    side: side === 'b' ? 'b' : 'w',
    eco: 'PGN',
    description: `Imported study with ${chapters.length} trainable chapter${chapters.length === 1 ? '' : 's'}.`,
    custom: true,
    chapters
  };
}

export function hydrateDeck(deck) {
  const chapters = (deck.chapters || []).map((chapter, index) => {
    if (Array.isArray(chapter.moves) && chapter.moves.length) return chapter;
    const parsed = parseStudyChapterPgn(chapter.pgn, chapter.name || `Chapter ${index + 1}`);
    if (!parsed) return null;
    return {
      ...chapter,
      name: chapter.name || parsed.name,
      startFen: parsed.startFen,
      moves: parsed.moves
    };
  }).filter(Boolean);
  return { ...deck, chapters };
}

export function listDeckCards(deck) {
  const hydrated = hydrateDeck(deck);
  const cards = [];
  for (const chapter of hydrated.chapters) {
    for (const move of chapter.moves) {
      if (move.color !== hydrated.side) continue;
      cards.push({
        cardId: `${hydrated.id}:${chapter.id}:${move.ply}`,
        deckId: hydrated.id,
        deckTitle: hydrated.title,
        chapterId: chapter.id,
        chapterName: chapter.name,
        side: hydrated.side,
        ply: move.ply,
        moveNumber: Math.floor(move.ply / 2) + 1,
        fenBefore: move.fenBefore,
        fenAfter: move.fenAfter,
        expectedSan: move.san,
        expectedUci: move.uci,
        from: move.from,
        to: move.to,
        comment: move.comment,
        chapterMoves: chapter.moves
      });
    }
  }
  return cards;
}

export function reviewSrsCard(previous, { correctFirstTry, usedHint = false, now = Date.now() }) {
  const prev = previous || {
    box: 0,
    ease: 2.5,
    reps: 0,
    lapses: 0,
    streak: 0,
    lastReviewedAt: 0,
    dueAt: now
  };
  const success = Boolean(correctFirstTry && !usedHint);
  let nextBox;
  let nextEase = Number(prev.ease) || 2.5;
  let reps = Number(prev.reps) || 0;
  let lapses = Number(prev.lapses) || 0;
  let streak = Number(prev.streak) || 0;

  if (success) {
    reps += 1;
    streak += 1;
    nextBox = Math.min(5, Math.max(1, (Number(prev.box) || 0) + 1));
    nextEase = Math.min(2.9, Number((nextEase + 0.08).toFixed(2)));
  } else {
    streak = 0;
    lapses += 1;
    nextBox = 0;
    nextEase = Math.max(1.3, Number((nextEase - 0.2).toFixed(2)));
  }

  const baseInterval = LEITNER_INTERVALS_MS[nextBox] || LEITNER_INTERVALS_MS[1];
  const scaledInterval = nextBox >= 2
    ? Math.round(baseInterval * (nextEase / 2.5))
    : baseInterval;

  return {
    box: nextBox,
    ease: nextEase,
    reps,
    lapses,
    streak,
    lastReviewedAt: now,
    dueAt: now + scaledInterval,
    intervalMs: scaledInterval
  };
}

export function summarizeDeckSrs(deck, progressMap = {}, now = Date.now()) {
  const cards = listDeckCards(deck);
  let due = 0;
  let fresh = 0;
  let learning = 0;
  let mastered = 0;
  const boxes = [0, 0, 0, 0, 0, 0];

  for (const card of cards) {
    const state = progressMap[card.cardId];
    if (!state) {
      fresh += 1;
      due += 1;
      boxes[0] += 1;
      continue;
    }
    const box = Math.max(0, Math.min(5, Number(state.box) || 0));
    boxes[box] += 1;
    if (box >= 4) mastered += 1;
    else learning += 1;
    if (Number(state.dueAt || 0) <= now) due += 1;
  }

  return {
    total: cards.length,
    due,
    fresh,
    learning,
    mastered,
    masteryPct: cards.length ? Math.round((mastered / cards.length) * 100) : 0,
    boxes
  };
}

export function formatSrsInterval(ms) {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  const hours = Math.round(ms / HOUR);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(ms / DAY);
  return `${days}d`;
}

export function readListudyProgress() {
  try {
    const raw = JSON.parse(localStorage.getItem(LISTUDY_STORAGE_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (_error) {
    return {};
  }
}

export function saveListudyProgress(progress) {
  try { localStorage.setItem(LISTUDY_STORAGE_KEY, JSON.stringify(progress)); } catch (_error) { /* ignore */ }
}

export function readCustomListudyDecks() {
  try {
    const raw = JSON.parse(localStorage.getItem(LISTUDY_DECKS_KEY) || '[]');
    return Array.isArray(raw) ? raw.map(hydrateDeck).filter((d) => d.chapters.length > 0) : [];
  } catch (_error) {
    return [];
  }
}

export function saveCustomListudyDecks(decks) {
  try { localStorage.setItem(LISTUDY_DECKS_KEY, JSON.stringify(decks)); } catch (_error) { /* ignore */ }
}
