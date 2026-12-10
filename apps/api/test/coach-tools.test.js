'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  OPENAI_TOOL_SCHEMAS,
  executeCoachTool,
  runToolCallingCoach,
  validateCoachEndpointUrl,
  validateFen
} = require('../src/coach-tools');
const { analyze, engineStatus, shutdown } = require('../src/engine');

test.after(() => {
  shutdown();
});

test('validateFen accepts valid FENs and rejects multiline or malformed FENs', () => {
  assert.equal(validateFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').ok, true);
  assert.equal(validateFen('not-a-fen').ok, false);
  assert.equal(validateFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1\ngo depth 1').ok, false);
});

test('validateCoachEndpointUrl enforces HTTPS and blocks SSRF metadata/private IPs', () => {
  assert.doesNotThrow(() => validateCoachEndpointUrl('https://api.openai.com/v1'));
  assert.doesNotThrow(() => validateCoachEndpointUrl('http://127.0.0.1:11434'));
  assert.throws(() => validateCoachEndpointUrl('http://example.com/v1'), /HTTPS/);
  assert.throws(() => validateCoachEndpointUrl('https://169.254.169.254/latest'), /not permitted/);
  assert.throws(() => validateCoachEndpointUrl('https://10.0.0.5/v1'), /not permitted/);
});

test('inspect_position_tactics deterministically detects hanging pieces and checks', async () => {
  // White queen on d4 is attacked by Black pawn on c5 and undefended; White also has Re8#
  const fen = '6k1/5ppp/8/2p5/3Q4/8/5PPP/4R1K1 w - - 0 1';
  const result = await executeCoachTool('inspect_position_tactics', { fen });
  assert.equal(result.ok, true);
  assert.equal(result.sideToMove, 'White');
  assert.equal(result.hangingPieces.some((p) => p.square === 'd4' && p.piece === 'queen'), true);
  assert.equal(result.forcingMoves.checks.includes('Re8#'), true);
});

test('search_opening_database and query_training_puzzles query the real offline databases', async () => {
  const eco = await executeCoachTool('search_opening_database', { query: 'Caro-Kann', limit: 5 });
  assert.equal(eco.ok, true);
  assert.ok(eco.catalogSize > 3000, 'Should search the 3,865-line ECO database');
  assert.ok(eco.matches.length >= 1);

  const puzzles = await executeCoachTool('query_training_puzzles', { theme: 'fork', count: 3 });
  assert.equal(puzzles.ok, true);
  assert.ok(puzzles.catalogSize > 1000, 'Should search the 1,521-puzzle offline DB');
  assert.equal(puzzles.puzzles.length, 3);
});

test('classify_chess_move rejects illegal moves cleanly and classifies legal moves with real Stockfish', { skip: !engineStatus().binaryExists, timeout: 30000 }, async () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const illegal = await executeCoachTool('classify_chess_move', { fen, move: 'Qh8' }, { analyzeFn: analyze });
  assert.equal(illegal.ok, true);
  assert.equal(illegal.legal, false);
  assert.match(illegal.error, /not a legal move/i);

  const mate = await executeCoachTool('classify_chess_move', { fen, move: 'Rd8#', depth: 8 }, { analyzeFn: analyze });
  assert.equal(mate.ok, true);
  assert.equal(mate.legal, true);
  assert.equal(mate.givesCheckmate, true);
  assert.ok(['best', 'only-move', 'great', 'brilliant'].includes(mate.classification.type), `Expected top grade for Rd8#, got ${mate.classification.type}`);

  const blunder = await executeCoachTool('classify_chess_move', { fen, move: 'Rd7', depth: 8 }, { analyzeFn: analyze });
  assert.equal(blunder.ok, true);
  assert.equal(blunder.legal, true);
  assert.ok(['blunder', 'mistake', 'miss'].includes(blunder.classification.type), `Expected severe error for missing mate-in-1, got ${blunder.classification.type}`);
});

test('runToolCallingCoach runs multi-turn Cloud tool calls (Stockfish + Move Classifier + Reviewed Game) to ground weak models', { skip: !engineStatus().binaryExists, timeout: 30000 }, async () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  const review = {
    headers: { White: '1qschool1', Black: 'Opponent', Result: '0-1' },
    summaries: { w: { accuracy: 74 }, b: { accuracy: 86 } },
    records: [
      {
        moveNumber: 22,
        color: 'w',
        san: 'Kf1',
        uci: 'g1f1',
        prevFen: fen,
        fen: '6k1/5ppp/8/8/8/8/5PPP/3R1K2 b - - 1 22',
        classification: { type: 'blunder', winDrop: 49.5, bestMove: 'Rd8#', bestMoveUci: 'd1d8', beforeCp: 10000, afterCp: 0 }
      }
    ]
  };

  let callCount = 0;
  let capturedToolPayloads = [];
  const mockFetch = async (_url, options) => {
    callCount += 1;
    const reqBody = JSON.parse(options.body);
    assert.equal(Array.isArray(reqBody.tools), true);
    assert.equal(reqBody.tools.length, OPENAI_TOOL_SCHEMAS.length);

    if (callCount === 1) {
      // Round 1: weak model asks to inspect the reviewed game first
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: 'call_1',
                type: 'function',
                function: { name: 'inspect_reviewed_game', arguments: JSON.stringify({ filter: 'critical' }) }
              }]
            }
          }]
        })
      };
    }

    if (callCount === 2) {
      // Round 2: model verifies both Stockfish and Move Classifier on the critical FEN
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'call_2',
                  type: 'function',
                  function: { name: 'stockfish_analyze_position', arguments: JSON.stringify({ fen, depth: 8, multiPv: 2 }) }
                },
                {
                  id: 'call_3',
                  type: 'function',
                  function: { name: 'classify_chess_move', arguments: JSON.stringify({ fen, move: 'Rd8#', depth: 8 }) }
                }
              ]
            }
          }]
        })
      };
    }

    // Round 3: capture the grounded tool results fed back to the model
    capturedToolPayloads = reqBody.messages
      .filter((m) => m.role === 'tool')
      .map((m) => ({ name: m.name, data: JSON.parse(m.content) }));

    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{
          message: {
            role: 'assistant',
            content: 'On move 22, Kf1 was a blunder (49.5% win drop). Stockfish confirms 22. Rd8# is checkmate and our move classifier grades it as best.'
          }
        }]
      })
    };
  };

  const out = await runToolCallingCoach({
    provider: 'cloud',
    config: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-test-key' },
    question: 'What was my biggest mistake and what if I played Rd8#?',
    review,
    analyzeFn: analyze,
    fetchImpl: mockFetch
  });

  assert.equal(callCount, 3);
  assert.equal(out.toolCalls.length, 3);
  assert.deepEqual(
    out.toolCalls.map((t) => t.name),
    ['inspect_reviewed_game', 'stockfish_analyze_position', 'classify_chess_move']
  );
  assert.equal(out.toolCalls.every((t) => t.ok), true);

  const sfPayload = capturedToolPayloads.find((p) => p.name === 'stockfish_analyze_position')?.data;
  assert.equal(sfPayload.bestMoveUci, 'd1d8');
  assert.equal(sfPayload.bestMoveSan, 'Rd8#');

  const clsPayload = capturedToolPayloads.find((p) => p.name === 'classify_chess_move')?.data;
  assert.equal(clsPayload.legal, true);
  assert.equal(clsPayload.givesCheckmate, true);
  assert.ok(['best', 'only-move', 'great', 'brilliant'].includes(clsPayload.classification.type));
});

test('runToolCallingCoach falls back gracefully with pre-grounded Stockfish evidence when an endpoint rejects tools', async () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
  let calls = 0;
  const mockAnalyze = async () => ({
    score: '#M1',
    rawCp: 10000,
    mate: 1,
    bestMoveUci: 'd1d8',
    depth: 14,
    alternatives: [{ rank: 1, score: '#M1', rawCp: 10000, mate: 1, bestMoveUci: 'd1d8', pv: 'd1d8' }]
  });
  const mockFetch = async (_url, options) => {
    calls += 1;
    const body = JSON.parse(options.body);
    if (calls === 1) {
      assert.ok(body.tools);
      return {
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: 'model does not support tools' })
      };
    }
    assert.equal(body.tools, undefined);
    const injected = body.messages.find((m) => String(m.content).includes('Verified tool evidence'));
    assert.ok(injected, 'Should inject pre-grounded Stockfish + tactics evidence on fallback');
    assert.match(injected.content, /Rd8#/);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        message: { role: 'assistant', content: 'Grounded answer: Rd8# is forced mate in 1.' }
      })
    };
  };

  const out = await runToolCallingCoach({
    provider: 'ollama',
    config: { baseUrl: 'http://127.0.0.1:11434', model: 'tinyllama' },
    question: `Analyze this position: ${fen}`,
    analyzeFn: mockAnalyze,
    fetchImpl: mockFetch
  });

  assert.equal(calls, 2);
  assert.match(out.reply, /Rd8#/);
  assert.equal(out.toolCalls.some((t) => t.name === 'stockfish_analyze_position' && t.ok), true);
  assert.equal(out.toolCalls.some((t) => t.name === 'inspect_position_tactics' && t.ok), true);
});
