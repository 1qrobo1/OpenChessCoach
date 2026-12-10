import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTER_LISTUDY_DECKS,
  formatSrsInterval,
  listDeckCards,
  parseMultiChapterStudyPgn,
  reviewSrsCard,
  summarizeDeckSrs
} from './listudy-srs.js';

test('starter Listudy decks parse into valid trainable opening cards', () => {
  assert.ok(STARTER_LISTUDY_DECKS.length >= 4);
  for (const deck of STARTER_LISTUDY_DECKS) {
    const cards = listDeckCards(deck);
    assert.ok(cards.length >= 4, `Deck ${deck.id} should produce cards`);
    for (const card of cards) {
      assert.equal(card.side, deck.side);
      assert.ok(card.fenBefore.includes(' '));
      assert.ok(card.expectedSan.length >= 2);
      assert.ok(card.expectedUci.length >= 4);
    }
  }
});

test('SM-2 / Leitner scheduler promotes on clean recall and resets on lapse', () => {
  const now = 1_700_000_000_000;
  const first = reviewSrsCard(null, { correctFirstTry: true, now });
  assert.equal(first.box, 1);
  assert.equal(first.streak, 1);
  assert.ok(first.dueAt > now);

  const second = reviewSrsCard(first, { correctFirstTry: true, now: now + 1000 });
  assert.equal(second.box, 2);
  assert.equal(second.streak, 2);
  assert.ok(second.intervalMs > first.intervalMs);

  const lapsed = reviewSrsCard(second, { correctFirstTry: false, now: now + 2000 });
  assert.equal(lapsed.box, 0);
  assert.equal(lapsed.streak, 0);
  assert.equal(lapsed.lapses, 1);
  assert.ok(lapsed.ease < second.ease);
  assert.equal(formatSrsInterval(lapsed.intervalMs), '10m');
});

test('multi-chapter PGN study parser imports multiple chapters and summarizes SRS', () => {
  const pgn = `
[Event "London Chapter 1"]
1. d4 d5 2. Bf4 Nf6 3. e3 e6 4. Nf3

[Event "London Chapter 2"]
1. d4 Nf6 2. Bf4 g6 3. e3 Bg7 4. Nf3
`;
  const deck = parseMultiChapterStudyPgn(pgn, { title: 'My London', side: 'w' });
  assert.ok(deck);
  assert.equal(deck.chapters.length, 2);
  const summary = summarizeDeckSrs(deck, {}, Date.now());
  assert.equal(summary.total, 8);
  assert.equal(summary.due, 8);
  assert.equal(summary.mastered, 0);
});
