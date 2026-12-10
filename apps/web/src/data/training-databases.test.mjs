import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { CURATED_OPENING_COURSES } from './training-presets.js';
import { ENDGAME_CATEGORIES, ENDGAME_TRAINER_BANK, STARTER_CONVERSION_SET } from './endgame-bank.js';
import { CURATED_GM_GAMES, LIVE_GM_ROSTER, parseGmGameForGuessing, scoreGmGuess } from './gm-games-bank.js';
import { STARTER_LISTUDY_DECKS, listDeckCards } from '../state/listudy-srs.js';

function playUci(chess, uci) {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci[4] || undefined;
  return chess.move({ from, to, ...(promotion ? { promotion } : {}) });
}

test('all curated opening courses have 100% legal move sequences', () => {
  assert.ok(CURATED_OPENING_COURSES.length >= 10);
  for (const course of CURATED_OPENING_COURSES) {
    const chess = new Chess(course.startFen);
    assert.ok(course.moves.length >= 6, `${course.id} should have at least 6 plies`);
    for (const step of course.moves) {
      const played = playUci(chess, step.uci);
      assert.ok(played, `Illegal UCI ${step.uci} (${step.move}) in course ${course.id}`);
      assert.equal(played.color, step.color, `Color mismatch in ${course.id} for ${step.move}`);
    }
  }
});

test('all expanded Listudy starter decks parse into valid SRS cards across White and Black', () => {
  assert.ok(STARTER_LISTUDY_DECKS.length >= 14);
  const whiteDecks = STARTER_LISTUDY_DECKS.filter((d) => d.side === 'w');
  const blackDecks = STARTER_LISTUDY_DECKS.filter((d) => d.side === 'b');
  assert.ok(whiteDecks.length >= 6);
  assert.ok(blackDecks.length >= 6);
  for (const deck of STARTER_LISTUDY_DECKS) {
    assert.ok(deck.chapters.length >= 2, `Deck ${deck.id} should have at least 2 chapters`);
    const cards = listDeckCards(deck);
    assert.ok(cards.length >= 8, `Deck ${deck.id} should yield at least 8 trainable cards`);
  }
});

test('all Endgame Trainer bank positions have valid FENs and 100% legal solution lines', () => {
  assert.ok(ENDGAME_TRAINER_BANK.length >= 24);
  const categoryIds = new Set(ENDGAME_CATEGORIES.map((c) => c.id).filter((id) => id !== 'all'));
  for (const cat of categoryIds) {
    const count = ENDGAME_TRAINER_BANK.filter((p) => p.category === cat).length;
    assert.ok(count >= 6, `Endgame category ${cat} should have at least 6 drills (found ${count})`);
  }
  for (const puzzle of ENDGAME_TRAINER_BANK) {
    const chess = new Chess(puzzle.prevFen);
    assert.equal(chess.turn(), puzzle.color, `Turn mismatch in ${puzzle.puzzleKey}`);
    assert.equal(puzzle.solution[0], puzzle.answerUci, `answerUci mismatch in ${puzzle.puzzleKey}`);
    for (const uci of puzzle.solution) {
      const played = playUci(chess, uci);
      assert.ok(played, `Illegal solution UCI ${uci} in ${puzzle.puzzleKey}`);
    }
  }
});

test('all Conversion starter positions are legal', () => {
  assert.ok(STARTER_CONVERSION_SET.length >= 8);
  for (const item of STARTER_CONVERSION_SET) {
    const c1 = new Chess(item.prevFen);
    assert.ok(playUci(c1, item.uci), `Illegal played move ${item.uci} in ${item.puzzleKey}`);
    const c2 = new Chess(item.prevFen);
    assert.ok(playUci(c2, item.answerUci), `Illegal answer move ${item.answerUci} in ${item.puzzleKey}`);
  }
});

test('all curated GM games parse cleanly for Guess the GM Move and score guesses accurately', () => {
  assert.ok(CURATED_GM_GAMES.length >= 8);
  assert.ok(LIVE_GM_ROSTER.length >= 5);
  for (const raw of CURATED_GM_GAMES) {
    const parsed = parseGmGameForGuessing(raw);
    assert.ok(parsed, `Failed to parse GM game ${raw.id}`);
    assert.ok(parsed.plies.length >= 12, `GM game ${raw.id} too short`);
    assert.ok(parsed.guessPlies.length >= 3, `GM game ${raw.id} has too few guess plies`);
  }

  const sample = parseGmGameForGuessing(CURATED_GM_GAMES[0]);
  const firstGuess = sample.guessPlies[0];
  assert.equal(
    scoreGmGuess({ playedUci: firstGuess.uci, playedSan: firstGuess.san, expectedMove: firstGuess }).points,
    100
  );
  assert.equal(
    scoreGmGuess({ playedUci: firstGuess.uci, playedSan: firstGuess.san, expectedMove: firstGuess, usedHint: true }).points,
    70
  );
  assert.equal(
    scoreGmGuess({ playedUci: 'a2a3', playedSan: 'a3', expectedMove: firstGuess }).matched,
    false
  );
});
