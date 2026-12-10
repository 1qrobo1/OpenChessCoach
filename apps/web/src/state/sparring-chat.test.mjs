import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTIVE_BOT_PERSONAS, BOT_PERSONAS, buildDeterministicBotChat } from './sparring-chat.js';

test('BOT_PERSONAS defines all 5 Maia bots with ascending Elo targets', () => {
  assert.deepEqual(BOT_PERSONAS.map((b) => b.id), ['kid', 'looter', 'fan', 'captain', 'ghost']);
  assert.deepEqual(BOT_PERSONAS.map((b) => b.elo), [400, 1100, 1500, 1900, 2200]);
  assert.ok(BOT_PERSONAS.every((b) => b.name === `Maia ${b.elo}`));
});

test('buildDeterministicBotChat returns identical output for identical inputs without eval or SAN leaks', () => {
  const persona = BOT_PERSONAS[2]; // Maia 1500
  const input = {
    persona,
    move: { uci: 'e7e5', san: 'e5', from: 'e7', to: 'e5' },
    ply: 2,
    tilt: 0
  };
  const first = buildDeterministicBotChat(input);
  const second = buildDeterministicBotChat(input);
  assert.deepEqual(first, second);
  assert.equal(first.category, 'opening');
  assert.ok(!/[+-]\d+\.\d/.test(first.text), 'chat must never leak numeric eval scores');
  assert.ok(!/\be5\b/.test(first.text), 'chat must never leak SAN move notation');
});

test('buildDeterministicBotChat routes board events to matching deterministic categories', () => {
  const persona = BOT_PERSONAS[1]; // Maia 1100
  assert.equal(buildDeterministicBotChat({ persona, move: { uci: 'd8h4', san: 'Qh4+' }, ply: 12 }).category, 'check');
  assert.equal(buildDeterministicBotChat({ persona, move: { uci: 'e8g8', san: 'O-O' }, ply: 10 }).category, 'castle');
  assert.equal(buildDeterministicBotChat({ persona, move: { uci: 'e5d4', san: 'exd4', captured: 'p' }, ply: 14 }).category, 'capture');
  assert.equal(buildDeterministicBotChat({ persona, move: { uci: 'a2a1q', san: 'a1=Q', promotion: 'q' }, ply: 40 }).category, 'promotion');
  assert.equal(buildDeterministicBotChat({ persona, gameOver: true, isCheckmate: true, playerDeliveredMate: true }).category, 'checkmate');
  assert.equal(buildDeterministicBotChat({ persona, gameOver: true, isDraw: true }).category, 'draw');
  assert.equal(buildDeterministicBotChat({ persona, playerResigned: true }).category, 'resigned');
});

test('adaptive bots produce deterministic adaptUp and adaptDown chat without eval leaks', () => {
  const tempo = ADAPTIVE_BOT_PERSONAS.find((b) => b.id === 'adapt-1200');
  assert.ok(tempo);
  const up = buildDeterministicBotChat({
    persona: tempo,
    move: { uci: 'g8f6', san: 'Nf6' },
    ply: 16,
    tilt: 0,
    adaptiveGear: 'up'
  });
  const down = buildDeterministicBotChat({
    persona: tempo,
    move: { uci: 'g8f6', san: 'Nf6' },
    ply: 16,
    tilt: 0,
    adaptiveGear: 'down'
  });
  assert.equal(up.category, 'adaptUp');
  assert.equal(down.category, 'adaptDown');
  assert.ok(!/[+-]\d+\.\d/.test(up.text));
  assert.ok(!/[+-]\d+\.\d/.test(down.text));
});
