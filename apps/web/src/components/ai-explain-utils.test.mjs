import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInsightsAiPrompt,
  buildKeyMomentAiPrompt,
  isAiExplainAvailable
} from './ai-explain-utils.js';

test('isAiExplainAvailable enforces strict enabled + coachChat divide', () => {
  assert.equal(isAiExplainAvailable(null), false);
  assert.equal(isAiExplainAvailable(undefined), false);
  assert.equal(isAiExplainAvailable({ enabled: false, features: { coachChat: true } }), false);
  assert.equal(isAiExplainAvailable({ enabled: true, features: { coachChat: false } }), false);
  assert.equal(isAiExplainAvailable({ enabled: true, features: {} }), false);
  assert.equal(isAiExplainAvailable({ enabled: true, features: { coachChat: true } }), true);
});

test('buildInsightsAiPrompt embeds game headers, accuracy, verdict, and weakest principle', () => {
  const prompt = buildInsightsAiPrompt(
    { headers: { White: '1qschool1', Black: 'Opponent' } },
    {
      winChance: 61,
      coachVerdict: 'Strong ideas early, but 2 costly blunders decided the swings.',
      accuracyChart: { whiteAccuracy: 74.5, blackAccuracy: 71.2 },
      principles: {
        opening: [{ id: 'develop', label: 'Develop pieces', score: 4 }],
        middlegame: [{ id: 'king', label: 'Guard your king', score: -4 }]
      }
    },
    'w'
  );
  assert.match(prompt, /1qschool1 vs Opponent/);
  assert.match(prompt, /74\.5%/);
  assert.match(prompt, /Guard your king/);
  assert.match(prompt, /Stockfish/);
});

test('buildKeyMomentAiPrompt includes move, classification, FEN, and deterministic note', () => {
  const prompt = buildKeyMomentAiPrompt(
    {
      moveNumber: 14,
      color: 'w',
      san: 'Nxe5',
      prevFen: 'r1bqk2r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 4 5',
      classification: { type: 'blunder', winDrop: 28.4 },
      bestMove: { san: 'd3' }
    },
    null,
    'Drops a full piece on e5.'
  );
  assert.match(prompt, /14\. Nxe5/);
  assert.match(prompt, /blunder/);
  assert.match(prompt, /28\.4/);
  assert.match(prompt, /d3/);
  assert.match(prompt, /Drops a full piece on e5/);
});
